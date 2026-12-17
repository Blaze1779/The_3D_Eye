"""Image-to-silhouette visual-hull reconstruction for The 3rd Eye."""

from __future__ import annotations

import base64
import cv2
import numpy as np
from scipy.ndimage import binary_closing, distance_transform_edt, gaussian_filter, label as label_components
from skimage.measure import marching_cubes


VIEW_RECTS = {
    # Normalized rectangles for the bundled three-view aircraft blueprint.
    "top": (0.08, 0.19, 0.33, 0.595),
    "front": (0.375, 0.12, 0.753, 0.31),
    "side": (0.36, 0.40, 0.75, 0.57),
}


def _crop_views(image, view_rects=None):
    height, width = image.shape[:2]
    rectangles = VIEW_RECTS if view_rects is None else view_rects
    if not isinstance(rectangles, dict):
        raise ValueError("View regions must be supplied as a named set of normalized rectangles.")
    views = {}
    for name in VIEW_RECTS:
        values = rectangles.get(name, VIEW_RECTS[name])
        if not isinstance(values, (list, tuple)) or len(values) != 4:
            raise ValueError(f"The {name} view region must contain four normalized coordinates.")
        left, top, right, bottom = (float(value) for value in values)
        if not all(np.isfinite(value) and 0 <= value <= 1 for value in (left, top, right, bottom)):
            raise ValueError(f"The {name} view region must stay inside the image.")
        if right - left < 0.015 or bottom - top < 0.015:
            raise ValueError(f"The {name} view region is too small.")
        x0, x1 = round(left * width), round(right * width)
        y0, y1 = round(top * height), round(bottom * height)
        crop = image[y0:y1, x0:x1]
        if crop.size == 0:
            raise ValueError("The image is too small to detect all three views.")
        views[name] = crop
    return views


def _silhouette(crop, threshold, view_name):
    gray = cv2.cvtColor(crop, cv2.COLOR_BGR2GRAY)
    crop_height, crop_width = gray.shape
    # Blueprint pages use both common polarities: pale strokes on a dark sheet
    # and dark ink on white paper. Use the crop border as a background sample so
    # the paper itself can never become the aircraft silhouette.
    margin_x = max(2, round(crop_width * 0.04))
    margin_y = max(2, round(crop_height * 0.04))
    border = np.concatenate((
        gray[:margin_y, :].ravel(),
        gray[-margin_y:, :].ravel(),
        gray[:, :margin_x].ravel(),
        gray[:, -margin_x:].ravel(),
    ))
    background_is_light = float(np.median(border)) >= 127
    polarity = cv2.THRESH_BINARY_INV if background_is_light else cv2.THRESH_BINARY
    _, binary = cv2.threshold(gray, threshold, 255, polarity)
    edge_columns = list(range(margin_x)) + list(range(crop_width - margin_x, crop_width))
    for column in edge_columns:
        if np.count_nonzero(binary[:, column]) >= crop_height * 0.45:
            binary[:, max(0, column - 1):min(crop_width, column + 2)] = 0
    edge_rows = list(range(margin_y)) + list(range(crop_height - margin_y, crop_height))
    for row in edge_rows:
        if np.count_nonzero(binary[row]) >= crop_width * 0.65:
            binary[max(0, row - 1):min(crop_height, row + 2), :] = 0
    # Close the small breaks common in scanned line drawings before tracing the
    # outer boundary. Keep this kernel small so nearby wing and fuselage lines do
    # not collapse into one rectangular patch.
    close_size = max(3, min(7, round(min(crop_height, crop_width) * 0.012) | 1))
    binary = cv2.morphologyEx(
        binary,
        cv2.MORPH_CLOSE,
        np.ones((close_size, close_size), dtype=np.uint8),
    )
    contours, _ = cv2.findContours(binary, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    if not contours:
        raise ValueError("No aircraft outline was found. Adjust the line threshold or view region.")

    image_area = crop.shape[0] * crop.shape[1]
    candidates = []
    for contour in contours:
        area = cv2.contourArea(contour)
        x, y, width, height = cv2.boundingRect(contour)
        if area < image_area * 0.0015:
            continue
        aspect = max(width / max(height, 1), height / max(width, 1))
        # Dimension rules and page borders are long, thin connected components.
        if aspect > 28 and area < image_area * 0.02:
            continue
        candidates.append((area, contour))
    if not candidates:
        raise ValueError("The detected outline is too small. Adjust the threshold or blueprint crop.")

    candidates.sort(key=lambda item: item[0], reverse=True)
    contour = candidates[0][1]
    mask = np.zeros(gray.shape, dtype=np.uint8)
    primary_area = candidates[0][0]
    # Retain large detached outline parts (for example, winglets) while dropping
    # isolated lettering and dimension marks from the crop.
    selected = [candidate for area, candidate in candidates if area >= max(image_area * 0.003, primary_area * 0.04)]
    cv2.drawContours(mask, selected, -1, 255, thickness=cv2.FILLED)
    if view_name == "top":
        # The top-view cabin outline is nested inside the wing silhouette. Fill its
        # centerline span so cabin/window loops do not punch a hole in the hull.
        center_start = int(crop_width * 0.37)
        center_end = int(crop_width * 0.63)
        for row in range(crop_height):
            center_pixels = np.flatnonzero(binary[row, center_start:center_end])
            if len(center_pixels):
                center = center_start + int((center_pixels[0] + center_pixels[-1]) / 2)
                x0 = min(center_start + int(center_pixels[0]), center - 2)
                x1 = max(center_start + int(center_pixels[-1]) + 1, center + 3)
                mask[row, x0:x1] = 255
        mask[:, :max(1, int(crop_width * 0.015))] = 0
    elif view_name == "front":
        # Remove narrow dimension rules clipped against either crop edge.
        edge = max(1, int(crop_width * 0.025))
        mask[:, :edge] = 0
        mask[:, -edge:] = 0
    x, y, width, height = cv2.boundingRect(contour)
    return mask, (x, y, width, height)


def _data_url(image):
    ok, encoded = cv2.imencode(".png", image)
    if not ok:
        raise ValueError("Could not prepare a view preview.")
    payload = base64.b64encode(encoded.tobytes()).decode("ascii")
    return f"data:image/png;base64,{payload}"


def _resize(mask, width, height):
    return cv2.resize(mask, (width, height), interpolation=cv2.INTER_NEAREST) > 0


def _visual_hull(masks, dimensions, resolution):
    length, span, height = dimensions
    longest = max(dimensions)
    nx = max(18, round(resolution * length / longest))
    ny = max(18, round(resolution * span / longest))
    nz = max(18, round(resolution * height / longest))

    # Top: this blueprint has nose-to-tail along image rows, and span across columns.
    top = _resize(masks["top"], ny, nx)
    # Side: image columns are length, rows are height (image Y points down).
    side = _resize(masks["side"], nx, nz).T[:, ::-1]
    # Front: image columns are span, rows are height.
    front = _resize(masks["front"], ny, nz).T[:, ::-1]

    return top[:, :, None] & side[:, None, :] & front[None, :, :]


def _surface_obj(occupied, dimensions):
    nx, ny, nz = occupied.shape
    length, span, height = dimensions
    spacing = np.asarray((length / nx, span / ny, height / nz), dtype=np.float32)

    closed = binary_closing(occupied, structure=np.ones((3, 3, 3), dtype=bool))
    labels, component_count = label_components(closed, structure=np.ones((3, 3, 3), dtype=np.uint8))
    component_sizes = np.bincount(labels.ravel())
    min_component_size = max(25, int(np.count_nonzero(closed) * 0.0005))
    keep = np.flatnonzero(component_sizes[1:] >= min_component_size) + 1
    if not len(keep) and component_count:
        keep = np.asarray([1 + np.argmax(component_sizes[1:])])

    # Tiny gaps between view silhouettes can split the fuselage and tail into
    # separate islands. Join nearby retained islands with a narrow, tapered spine.
    if len(keep) > 1:
        main_id = keep[np.argmax(component_sizes[keep])]
        connected = labels == main_id
        for component_id in keep:
            if component_id == main_id:
                continue
            component_points = np.argwhere(labels == component_id)
            distances, nearest = distance_transform_edt(~connected, return_indices=True)
            point_distances = distances[tuple(component_points.T)]
            point_index = int(np.argmin(point_distances))
            gap = float(point_distances[point_index])
            if gap > 32:
                continue
            end = component_points[point_index]
            start = nearest[(slice(None), *end)]
            steps = max(1, int(np.ceil(gap)))
            for amount in np.linspace(0, 1, steps + 1):
                center = np.rint(start * (1 - amount) + end * amount).astype(int)
                for dx in range(-2, 3):
                    for dy in range(-2, 3):
                        for dz in range(-2, 3):
                            if dx * dx + dy * dy + dz * dz > 4:
                                continue
                            point = center + (dx, dy, dz)
                            if np.all(point >= 0) and np.all(point < closed.shape):
                                connected[tuple(point)] = True
        closed = binary_closing(connected, structure=np.ones((3, 3, 3), dtype=bool))
    else:
        closed = np.isin(labels, keep)

    # Smooth the binary visual hull, then extract an interpolated isosurface instead
    # of exposing the individual cubes that made the first model look voxelated.
    field = np.pad(closed.astype(np.float32), 1, mode="constant")
    field = gaussian_filter(field, sigma=0.9)
    vertices, faces, _, _ = marching_cubes(
        field,
        level=0.5,
        spacing=tuple(spacing),
        allow_degenerate=False,
        method="lewiner",
    )
    # Fit the reconstructed silhouette hull to the dimensions entered by the user.
    vertex_min = vertices.min(axis=0)
    vertex_extent = vertices.max(axis=0) - vertex_min
    target_extent = np.asarray(dimensions, dtype=np.float32)
    vertices = (vertices - vertex_min) / np.maximum(vertex_extent, 1e-6) * target_extent
    vertices += np.asarray((-length / 2, -span / 2, 0.0), dtype=np.float32)
    faces = faces.astype(np.int64)
    surface_lines = ["# The 3rd Eye 3-view surface", ""]
    surface_lines.extend(f"v {x:.5f} {y:.5f} {z:.5f}" for x, y, z in vertices)
    surface_lines.append("")
    surface_lines.extend(f"f {a + 1} {b + 1} {c + 1}" for a, b, c in faces)

    edge_pairs = np.vstack((faces[:, [0, 1]], faces[:, [1, 2]], faces[:, [2, 0]]))
    edge_pairs.sort(axis=1)
    edge_pairs = np.unique(edge_pairs, axis=0)
    wire_lines = ["# The 3rd Eye line model", "o The_3rd_Eye_Lines", ""]
    wire_lines.extend(f"v {x:.5f} {y:.5f} {z:.5f}" for x, y, z in vertices)
    wire_lines.append("")
    wire_lines.extend(f"l {a + 1} {b + 1}" for a, b in edge_pairs)
    return (
        "\n".join(surface_lines) + "\n",
        "\n".join(wire_lines) + "\n",
        len(vertices),
        len(faces),
    )


def reconstruct(image_bytes, threshold=155, length=39.5, span=35.8, height=12.3, resolution=128, view_rects=None):
    encoded = np.frombuffer(image_bytes, dtype=np.uint8)
    image = cv2.imdecode(encoded, cv2.IMREAD_COLOR)
    if image is None:
        raise ValueError("Choose a readable PNG, JPG, or WEBP blueprint image.")
    if image.shape[1] < 400 or image.shape[0] < 250:
        raise ValueError("The blueprint is too small. Use an image at least 400 by 250 pixels.")

    dimensions = tuple(float(value) for value in (length, span, height))
    if any(not np.isfinite(value) or value <= 0 for value in dimensions):
        raise ValueError("Length, wingspan, and height must be positive numbers.")
    if not 80 <= int(threshold) <= 240:
        raise ValueError("Line threshold must be between 80 and 240.")

    crops = _crop_views(image, view_rects)
    masks = {}
    previews = {}
    bounds = {}
    for name, crop in crops.items():
        mask, bounds[name] = _silhouette(crop, int(threshold), name)
        masks[name] = mask
        overlay = crop.copy()
        outline_contours, _ = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        line_width = max(1, round(min(crop.shape[:2]) / 180))
        cv2.drawContours(overlay, outline_contours, -1, (170, 245, 226), line_width, cv2.LINE_AA)
        previews[name] = {
            "crop": _data_url(crop),
            "silhouette": _data_url(overlay),
            "mask": _data_url(mask),
            "bounds": list(bounds[name]),
        }

    occupied = _visual_hull(masks, dimensions, int(resolution))
    occupied_count = int(np.count_nonzero(occupied))
    if occupied_count < 100:
        raise ValueError("The three silhouettes overlap too little to form a model. Adjust the threshold.")

    model, line_model, vertex_count, triangle_count = _surface_obj(occupied, dimensions)
    return {
        "model": model,
        "line_model": line_model,
        "previews": previews,
        "stats": {
            "vertices": vertex_count,
            "triangles": triangle_count,
            "occupied_cells": occupied_count,
            "grid": list(occupied.shape),
            "dimensions": list(dimensions),
        },
    }
