# The 3rd Eye

The 3rd Eye is a local blueprint-to-3D workspace. Upload a three-view aircraft blueprint, mark the top/front/side regions, inspect the traced outlines, then view or download the reconstructed model as either a line model or a surface mesh.

## Start

For a one-click Windows start, double-click `start.bat`. It creates a project-local virtual environment, installs the listed packages, and starts the app.

Or from this folder, run:

```powershell
python -m pip install -r requirements.txt
python main.py
```

The app opens in your browser and runs locally. The included sample blueprint is loaded and reconstructed on startup. Leave the terminal window open while using the app. Three.js is loaded from jsDelivr, so the browser needs an internet connection for the 3D viewport.

Use **Download project ZIP** in the header to package and download the complete project, including the sample blueprint.

## Workflow

1. Open the included sample blueprint or choose a PNG, JPG, or WEBP image.
2. Set the aircraft's overall length, wingspan, and height in the blueprint's units.
3. If the sheet layout differs from the bundled sample, use **Adjust view regions** and drag one box around each orthographic view.
4. Adjust the line threshold if needed. Dark ink on light paper and light strokes on dark sheets are detected automatically.
5. Reconstruct the model. The traced top, front, and side outlines combine into a surface mesh.
6. Switch between **Lines** and **Surface**. The download button exports the selected mode as an OBJ; the line OBJ contains edges for use in tools such as Blender.

The initial view regions match the included sample layout and can be adjusted for other sheets. This is an outer shape inferred from three projections; details such as windows, engines, and landing gear are not modeled as separate parts. Line output traces the reconstructed mesh edges, so it shows the hull topology rather than every source drawing mark.

## Optional Blender workflow

Choose **Lines** before downloading the OBJ to get an edge-only model that can be opened in Blender. If you want editable paths traced directly from the original 2D drawing instead, Inkscape's [Trace Bitmap centerline mode](https://inkscape-manuals.readthedocs.io/en/latest/tracing-an-image.html) creates SVG paths; Blender can [import SVG paths as curves](https://docs.blender.org/manual/en/latest/files/import_export/svg_curve.html).
