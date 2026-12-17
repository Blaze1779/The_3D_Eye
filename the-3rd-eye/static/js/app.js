import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';

const $ = (selector) => document.querySelector(selector);
const DEFAULT_CROPS = {
  top: [0.08, 0.19, 0.33, 0.595],
  front: [0.375, 0.12, 0.753, 0.31],
  side: [0.36, 0.40, 0.75, 0.57],
};
const host = $('#canvas-host');
const viewport = $('#viewport');
const scene = new THREE.Scene();
scene.background = new THREE.Color('#151f28');

const camera = new THREE.PerspectiveCamera(42, 1, 0.01, 100000);
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.15;
host.appendChild(renderer.domElement);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.075;
controls.screenSpacePanning = true;

scene.add(new THREE.HemisphereLight(0xe7f4ff, 0x27343d, 1.9));
const keyLight = new THREE.DirectionalLight(0xfff4e7, 3.1);
keyLight.position.set(8, 12, 7);
scene.add(keyLight);
const fillLight = new THREE.DirectionalLight(0x82cfdf, 1.2);
fillLight.position.set(-8, 3, -6);
scene.add(fillLight);

const grid = new THREE.GridHelper(20, 20, 0x52626d, 0x33424d);
grid.material.transparent = true;
grid.material.opacity = 0.48;
scene.add(grid);

const modelMaterial = new THREE.MeshStandardMaterial({
  color: 0xb4dae7,
  roughness: 0.4,
  metalness: 0.18,
  side: THREE.DoubleSide,
});
const lineMaterial = new THREE.LineBasicMaterial({
  color: 0x79d1e7,
  transparent: true,
  opacity: 0.96,
  depthWrite: false,
});

let model = null;
let modelRadius = 10;
let renderMode = 'lines';
let sourceBlob = null;
let sourceName = 'Boeing 737-800 blueprint';
let sourceUrl = null;
let toastTimer = null;
let viewCrops = { ...DEFAULT_CROPS };
let savedCrops = { ...DEFAULT_CROPS };
let activeCropName = 'top';
let cropDragStart = null;

function showToast(message) {
  const toast = $('#toast');
  toast.textContent = message;
  toast.classList.add('visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('visible'), 3500);
}

function setStatus(message) {
  $('#app-status').textContent = message;
}

function resize() {
  const width = Math.max(1, host.clientWidth);
  const height = Math.max(1, host.clientHeight);
  renderer.setSize(width, height, false);
  camera.aspect = width / height;
  camera.updateProjectionMatrix();
}
new ResizeObserver(resize).observe(host);
resize();

function fitModel() {
  if (!model) return;
  const bounds = new THREE.Box3().setFromObject(model);
  const size = bounds.getSize(new THREE.Vector3());
  const center = bounds.getCenter(new THREE.Vector3());
  modelRadius = Math.max(size.x, size.y, size.z, 1) / 2;
  controls.target.copy(center);
  camera.position.copy(center).add(new THREE.Vector3(modelRadius * 1.6, modelRadius * 1.1, modelRadius * 1.85));
  camera.near = Math.max(modelRadius / 1000, 0.001);
  camera.far = modelRadius * 100;
  camera.updateProjectionMatrix();
  controls.minDistance = Math.max(modelRadius * 0.08, 0.02);
  controls.maxDistance = modelRadius * 30;
  controls.update();
  grid.position.set(center.x, bounds.min.y - Math.max(modelRadius * 0.03, 0.05), center.z);
}

function displayModel(url) {
  new OBJLoader().load(url, (object) => {
    object.traverse((child) => {
      if (!child.isMesh) return;
      child.material = modelMaterial;
      if (!child.geometry.getAttribute('normal')) child.geometry.computeVertexNormals();
      const edges = new THREE.WireframeGeometry(child.geometry);
      const lineSegments = new THREE.LineSegments(edges, lineMaterial);
      lineSegments.renderOrder = 2;
      lineSegments.visible = renderMode === 'lines';
      child.add(lineSegments);
      child.userData.lineSegments = lineSegments;
      child.material.visible = renderMode === 'surface';
    });

    const nextModel = new THREE.Group();
    nextModel.add(object);
    // Blueprint coordinates use Z as vertical; the viewer uses Y-up.
    nextModel.rotation.x = -Math.PI / 2;
    scene.add(nextModel);
    const bounds = new THREE.Box3().setFromObject(nextModel);
    nextModel.position.sub(bounds.getCenter(new THREE.Vector3()));
    nextModel.updateMatrixWorld(true);

    if (model) {
      scene.remove(model);
      model.traverse((child) => child.geometry?.dispose());
    }
    model = nextModel;
    fitModel();
    $('#empty-state').hidden = true;
    $('#download-model').disabled = false;
    $('#model-subtitle').textContent = renderMode === 'lines' ? 'Line model reconstructed from 3 views' : 'Surface reconstructed from 3 views';
    setStatus('Model ready');
  }, undefined, (error) => {
    console.error(error);
    setStatus('Model could not be displayed');
    if (!model) $('#empty-state').hidden = false;
    showToast('The model was generated, but the 3D view could not load it. Try again.');
  });
}

function setRenderMode(mode) {
  renderMode = mode;
  if (model) {
    model.traverse((child) => {
      if (!child.isMesh) return;
      const materials = Array.isArray(child.material) ? child.material : [child.material];
      materials.forEach((material) => { material.visible = mode === 'surface'; });
      if (child.userData.lineSegments) child.userData.lineSegments.visible = mode === 'lines';
    });
  }
  $('#line-mode').classList.toggle('active', mode === 'lines');
  $('#surface-mode').classList.toggle('active', mode === 'surface');
  $('#line-mode').setAttribute('aria-pressed', String(mode === 'lines'));
  $('#surface-mode').setAttribute('aria-pressed', String(mode === 'surface'));
  $('#download-model').title = `Download ${mode} OBJ`;
  $('#download-model').setAttribute('aria-label', `Download ${mode} OBJ`);
  if (model) $('#model-subtitle').textContent = mode === 'lines' ? 'Line model reconstructed from 3 views' : 'Surface reconstructed from 3 views';
}

function formatNumber(value) {
  return Math.round(value).toLocaleString();
}

function updateResult(result) {
  const { stats, previews } = result;
  $('#stat-vertices').textContent = formatNumber(stats.vertices);
  $('#stat-triangles').textContent = formatNumber(stats.triangles);
  $('#stat-grid').textContent = '3-view hull';
  $('#stat-size').textContent = stats.dimensions.map((value) => Number(value).toLocaleString(undefined, { maximumFractionDigits: 1 })).join(' × ');
  $('#analysis-state').textContent = 'Traced 3 view outlines';

  for (const name of ['top', 'front', 'side']) {
    const card = $(`#view-${name}`);
    const image = card.querySelector('img');
    image.src = previews[name].silhouette;
    card.classList.add('has-image');
  }
  displayModel(`${result.model_url}?v=${Date.now()}`);
}

async function reconstruct() {
  if (!sourceBlob) return showToast('Choose a blueprint image first.');
  const form = new FormData();
  form.append('blueprint', sourceBlob, sourceName);
  form.append('threshold', $('#threshold').value);
  form.append('length', $('#length').value);
  form.append('span', $('#span').value);
  form.append('height', $('#height').value);
  form.append('view_crops', JSON.stringify(viewCrops));

  const button = $('#reconstruct');
  button.disabled = true;
  $('#download-model').disabled = true;
  $('#busy-state').hidden = false;
  $('#empty-state').hidden = true;
  $('#model-subtitle').textContent = 'Building silhouettes and visual hull…';
  $('#analysis-state').textContent = 'Analyzing blueprint…';
  setStatus('Reconstructing');

  try {
    const response = await fetch('/api/reconstruct', { method: 'POST', body: form });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Reconstruction failed.');
    updateResult(result);
  } catch (error) {
    console.error(error);
    $('#analysis-state').textContent = 'Analysis needs attention';
    $('#model-subtitle').textContent = model ? 'Showing last successful model' : 'Waiting for reconstruction';
    $('#empty-state').hidden = Boolean(model);
    showToast(error.message || 'Could not reconstruct this blueprint.');
    setStatus('Needs attention');
  } finally {
    $('#busy-state').hidden = true;
    button.disabled = false;
    $('#download-model').disabled = !model;
  }
}

function setBlueprint(blob, name) {
  sourceBlob = blob;
  sourceName = name;
  viewCrops = { ...DEFAULT_CROPS };
  if (sourceUrl) URL.revokeObjectURL(sourceUrl);
  sourceUrl = URL.createObjectURL(blob);
  $('#blueprint-preview').src = sourceUrl;
  $('#filename').textContent = name;
  $('#analysis-state').textContent = 'Ready to analyze';
  setStatus('Blueprint ready');
}

function cropPoint(event) {
  const bounds = $('#crop-overlay').getBoundingClientRect();
  return {
    x: Math.max(0, Math.min(1000, (event.clientX - bounds.left) / bounds.width * 1000)),
    y: Math.max(0, Math.min(1000, (event.clientY - bounds.top) / bounds.height * 1000)),
  };
}

function renderCropRegions() {
  const group = $('#crop-rectangles');
  group.replaceChildren();
  for (const name of ['top', 'front', 'side']) {
    const [left, top, right, bottom] = viewCrops[name];
    const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    rect.setAttribute('x', String(left * 1000));
    rect.setAttribute('y', String(top * 1000));
    rect.setAttribute('width', String((right - left) * 1000));
    rect.setAttribute('height', String((bottom - top) * 1000));
    rect.setAttribute('class', `crop-region${name === activeCropName ? ' active' : ''}`);
    group.appendChild(rect);

    const label = document.createElementNS('http://www.w3.org/2000/svg', 'text');
    label.setAttribute('x', String(left * 1000 + 8));
    label.setAttribute('y', String(top * 1000 + 24));
    label.setAttribute('class', 'crop-region-label');
    label.textContent = name.toUpperCase();
    group.appendChild(label);
  }
}

function setActiveCrop(name) {
  activeCropName = name;
  document.querySelectorAll('.crop-type').forEach((button) => {
    button.classList.toggle('active', button.dataset.crop === name);
  });
  $('#crop-instructions').textContent = `Drag a box around the ${name} view.`;
  renderCropRegions();
}

function sizeCropStage() {
  const image = $('#crop-image');
  if (!image.naturalWidth || !image.naturalHeight) return;
  const stage = $('#crop-stage');
  const aspect = image.naturalWidth / image.naturalHeight;
  const maxWidth = Math.min(window.innerWidth - 56, 1020);
  const maxHeight = Math.min(window.innerHeight * 0.6, 650);
  const width = Math.min(maxWidth, maxHeight * aspect);
  stage.style.width = `${width}px`;
  stage.style.height = `${width / aspect}px`;
  renderCropRegions();
}

function openCropDialog() {
  if (!sourceUrl) return showToast('Choose a blueprint image first.');
  savedCrops = { ...viewCrops };
  $('#crop-modal').hidden = false;
  $('#crop-image').onload = sizeCropStage;
  $('#crop-image').src = sourceUrl;
  setActiveCrop('top');
  if ($('#crop-image').complete) sizeCropStage();
}

function closeCropDialog(keepChanges) {
  if (!keepChanges) viewCrops = { ...savedCrops };
  $('#crop-modal').hidden = true;
  cropDragStart = null;
  $('#crop-draft').style.display = 'none';
}

async function useSample() {
  try {
    const response = await fetch('/api/sample');
    if (!response.ok) throw new Error('Sample blueprint could not be loaded.');
    setBlueprint(await response.blob(), 'Boeing 737-800 blueprint');
  } catch (error) {
    showToast(error.message);
  }
}

$('#choose-file').addEventListener('click', () => $('#blueprint-file').click());
$('#blueprint-file').addEventListener('change', (event) => {
  const file = event.currentTarget.files?.[0];
  if (!file) return;
  setBlueprint(file, file.name);
  event.currentTarget.value = '';
});
$('#use-sample').addEventListener('click', useSample);
$('#reconstruct').addEventListener('click', reconstruct);
$('#threshold').addEventListener('input', (event) => {
  $('#threshold-value').value = event.currentTarget.value;
});
$('#crop-views').addEventListener('click', openCropDialog);
$('#close-crops').addEventListener('click', () => closeCropDialog(false));
$('#cancel-crops').addEventListener('click', () => closeCropDialog(false));
$('#save-crops').addEventListener('click', () => closeCropDialog(true));
$('#reset-crops').addEventListener('click', () => {
  viewCrops = Object.fromEntries(Object.entries(DEFAULT_CROPS).map(([name, rect]) => [name, [...rect]]));
  renderCropRegions();
});
document.querySelectorAll('.crop-type').forEach((button) => {
  button.addEventListener('click', () => setActiveCrop(button.dataset.crop));
});
$('#crop-overlay').addEventListener('pointerdown', (event) => {
  if (event.button !== 0) return;
  event.preventDefault();
  cropDragStart = cropPoint(event);
  $('#crop-overlay').setPointerCapture(event.pointerId);
  const draft = $('#crop-draft');
  draft.setAttribute('x', String(cropDragStart.x));
  draft.setAttribute('y', String(cropDragStart.y));
  draft.setAttribute('width', '0');
  draft.setAttribute('height', '0');
  draft.style.display = 'block';
});
$('#crop-overlay').addEventListener('pointermove', (event) => {
  if (!cropDragStart) return;
  const point = cropPoint(event);
  const draft = $('#crop-draft');
  draft.setAttribute('x', String(Math.min(point.x, cropDragStart.x)));
  draft.setAttribute('y', String(Math.min(point.y, cropDragStart.y)));
  draft.setAttribute('width', String(Math.abs(point.x - cropDragStart.x)));
  draft.setAttribute('height', String(Math.abs(point.y - cropDragStart.y)));
});
$('#crop-overlay').addEventListener('pointerup', (event) => {
  if (!cropDragStart) return;
  const point = cropPoint(event);
  const left = Math.min(point.x, cropDragStart.x) / 1000;
  const top = Math.min(point.y, cropDragStart.y) / 1000;
  const right = Math.max(point.x, cropDragStart.x) / 1000;
  const bottom = Math.max(point.y, cropDragStart.y) / 1000;
  cropDragStart = null;
  $('#crop-draft').style.display = 'none';
  if (right - left < 0.015 || bottom - top < 0.015) return;
  viewCrops[activeCropName] = [left, top, right, bottom];
  renderCropRegions();
});
window.addEventListener('resize', sizeCropStage);
window.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && !$('#crop-modal').hidden) closeCropDialog(false);
});

const dropZone = $('#drop-zone');
dropZone.addEventListener('dragover', (event) => { event.preventDefault(); dropZone.classList.add('drag-over'); });
dropZone.addEventListener('dragleave', () => dropZone.classList.remove('drag-over'));
dropZone.addEventListener('drop', (event) => {
  event.preventDefault();
  dropZone.classList.remove('drag-over');
  const file = [...(event.dataTransfer?.files || [])].find((candidate) => candidate.type.startsWith('image/'));
  if (!file) return showToast('Drop a PNG, JPG, or WEBP blueprint image.');
  setBlueprint(file, file.name);
});

document.querySelectorAll('.view-tab').forEach((button) => {
  button.addEventListener('click', () => {
    if (!model) return;
    const preset = button.dataset.view;
    const target = controls.target.clone();
    const distance = modelRadius * 2.8;
    const directions = {
      perspective: new THREE.Vector3(1.45, 1.05, 1.7),
      front: new THREE.Vector3(0, 0.2, 1),
      top: new THREE.Vector3(0, 1, 0.001),
      side: new THREE.Vector3(1, 0.2, 0),
    };
    camera.position.copy(target).add(directions[preset].normalize().multiplyScalar(distance));
    camera.up.set(0, 1, 0);
    camera.lookAt(target);
    controls.update();
    document.querySelectorAll('.view-tab').forEach((item) => item.classList.toggle('active', item === button));
  });
});

$('#fit-view').addEventListener('click', fitModel);
$('#line-mode').addEventListener('click', () => setRenderMode('lines'));
$('#surface-mode').addEventListener('click', () => setRenderMode('surface'));
$('#download-model').addEventListener('click', () => {
  window.location.href = `/api/model?download=1&mode=${renderMode}`;
});
$('#snapshot').addEventListener('click', () => {
  renderer.domElement.toBlob((blob) => {
    if (!blob) return showToast('Could not save the viewport image.');
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'the-3rd-eye-preview.png';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }, 'image/png');
});

window.addEventListener('keydown', (event) => {
  if (event.ctrlKey || event.altKey || event.metaKey || event.target.matches('input, textarea')) return;
  const shortcuts = { '1': 'perspective', '2': 'front', '3': 'top', '4': 'side' };
  if (shortcuts[event.key]) $(`.view-tab[data-view="${shortcuts[event.key]}"]`).click();
  if (event.key.toLowerCase() === 'f') fitModel();
});

function animate() {
  requestAnimationFrame(animate);
  controls.update();
  renderer.render(scene, camera);
}
animate();
useSample().then(() => {
  if (sourceBlob) reconstruct();
});
