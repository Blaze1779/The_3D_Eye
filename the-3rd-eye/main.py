"""Launch The 3rd Eye blueprint-to-3D application."""

from __future__ import annotations

from io import BytesIO
import json
import os
from pathlib import Path
import socket
import threading
import webbrowser
from zipfile import ZIP_DEFLATED, ZipFile

from flask import Flask, jsonify, render_template, request, send_file, send_from_directory  # type: ignore[reportMissingImports]
from engine import reconstruct


ROOT = Path(__file__).resolve().parent
SAMPLE_BLUEPRINT = ROOT / "assets" / "sample-blueprint.png"
app = Flask(__name__)
app.config["MAX_CONTENT_LENGTH"] = 15 * 1024 * 1024
_latest_model = None
_latest_line_model = None


@app.get("/")
def home():
    return render_template("index.html")


@app.get("/assets/<path:filename>")
def assets(filename):
    return send_from_directory(ROOT / "assets", filename)


@app.get("/api/sample")
def sample_blueprint():
    return send_file(SAMPLE_BLUEPRINT, mimetype="image/png")


@app.post("/api/reconstruct")
def process_blueprint():
    global _latest_model, _latest_line_model
    uploaded = request.files.get("blueprint")
    if uploaded is None or not uploaded.filename:
        return jsonify(error="Choose a blueprint image first."), 400

    try:
        view_rects = json.loads(request.form.get("view_crops", "null"))
        result = reconstruct(
            uploaded.read(),
            threshold=request.form.get("threshold", 155),
            length=request.form.get("length", 39.5),
            span=request.form.get("span", 35.8),
            height=request.form.get("height", 12.3),
            view_rects=view_rects,
        )
    except (ValueError, TypeError, OverflowError) as error:
        return jsonify(error=str(error)), 400

    _latest_model = result["model"]
    _latest_line_model = result["line_model"]
    return jsonify(
        previews=result["previews"],
        stats=result["stats"],
        model_url="/api/model",
        source_name=uploaded.filename,
    )


@app.get("/api/model")
def generated_model():
    mode = "lines" if request.args.get("mode") == "lines" else "surface"
    selected_model = _latest_line_model if mode == "lines" else _latest_model
    if selected_model is None:
        return jsonify(error="Generate a model before downloading it."), 404
    download = request.args.get("download") == "1"
    return send_file(
        BytesIO(selected_model.encode("utf-8")),
        mimetype="text/plain",
        as_attachment=download,
        download_name=f"the-3rd-eye-{mode}.obj" if download else None,
        max_age=0,
    )


@app.get("/download/project")
def download_project():
    archive = BytesIO()
    with ZipFile(archive, "w", compression=ZIP_DEFLATED) as bundle:
        for folder, directories, filenames in os.walk(ROOT):
            directories[:] = [name for name in directories if name not in {"__pycache__", ".venv"}]
            for filename in filenames:
                path = Path(folder) / filename
                if path.suffix in {".pyc", ".pyo"}:
                    continue
                bundle.write(path, Path(ROOT.name) / path.relative_to(ROOT))
    archive.seek(0)
    return send_file(
        archive,
        mimetype="application/zip",
        as_attachment=True,
        download_name="The-3rd-Eye.zip",
        max_age=0,
    )


@app.errorhandler(413)
def too_large(_error):
    return jsonify(error="Blueprint images must be smaller than 15 MB."), 413


def _available_port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def main():
    port = _available_port()
    address = f"http://127.0.0.1:{port}/"
    thread = threading.Thread(
        target=lambda: app.run(host="127.0.0.1", port=port, threaded=True, use_reloader=False),
        daemon=True,
    )
    thread.start()
    print(f"The 3rd Eye is running at {address}")
    print("Keep this window open while using the app. Press Ctrl+C to stop.")
    webbrowser.open_new_tab(address)
    try:
        threading.Event().wait()
    except KeyboardInterrupt:
        print("\nStopping The 3rd Eye.")


if __name__ == "__main__":
    main()
