import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { DRACOLoader } from "three/examples/jsm/loaders/DRACOLoader.js";

let sharedDraco = null;
function getDracoLoader() {
  if (!sharedDraco) {
    sharedDraco = new DRACOLoader();
    sharedDraco.setDecoderPath("/draco/");
  }
  return sharedDraco;
}

/**
 * Mounts an interactive, studio-lit Three.js WebGL 3D viewer for a GLB asset.
 * Dynamically imports cleanly so pages without 3D assets pay 0 KB overhead.
 */
export function mountModelViewer(container, options = {}) {
  const {
    modelUrl,
    allowZoom = true,
    autoRotate = true,
    yawDeg = 32,
    pitchDeg = 28,
    exploded = true,
    onLoad,
    onError,
  } = options;

  let disposed = false;
  let rafId = null;
  let isVisible = true;
  let modelRoot = null;
  let initialCamPos = null;
  let initialTarget = new THREE.Vector3(0, 0, 0);

  const width = Math.max(container.clientWidth || 640, 240);
  const height = Math.max(container.clientHeight || 480, 180);

  const renderer = new THREE.WebGLRenderer({
    antialias: true,
    alpha: true,
    powerPreference: "high-performance",
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(width, height, false);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.15;
  renderer.domElement.className = "w-full h-full block touch-none outline-none cursor-grab active:cursor-grabbing";

  container.innerHTML = "";
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();

  // Studio 3-point + obsidian rim lighting matching portfolio theme
  scene.add(new THREE.AmbientLight(0xdce6f2, 1.1));
  scene.add(new THREE.HemisphereLight(0xf4f8ff, 0x202733, 1.05));

  const keyLight = new THREE.DirectionalLight(0xfff4e6, 2.2);
  keyLight.position.set(6, 10, 8);
  scene.add(keyLight);

  const fillLight = new THREE.DirectionalLight(0xbcd0e4, 1.0);
  fillLight.position.set(-7, 4, 8);
  scene.add(fillLight);

  const rimCyan = new THREE.DirectionalLight(0x6fa9b0, 1.45);
  rimCyan.position.set(-9, 5, -7);
  scene.add(rimCyan);

  const rimCopper = new THREE.DirectionalLight(0xc98a4b, 1.25);
  rimCopper.position.set(7, -2, -8);
  scene.add(rimCopper);

  const camera = new THREE.PerspectiveCamera(30, width / height, 0.05, 500);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.07;
  controls.enablePan = allowZoom;
  controls.enableZoom = allowZoom;
  controls.autoRotate = autoRotate;
  controls.autoRotateSpeed = 0.9;

  // Pause auto-spin once user manually interacts so orbiting feels precise
  const stopAutoOnInteract = () => {
    controls.autoRotate = false;
  };
  controls.addEventListener("start", stopAutoOnInteract);

  function frameModel(object) {
    const box = new THREE.Box3().setFromObject(object);
    const size = new THREE.Vector3();
    const center = new THREE.Vector3();
    box.getSize(size);
    box.getCenter(center);

    object.position.sub(center);

    const maxBox = new THREE.Box3().setFromObject(object);
    const radius = maxBox.getSize(new THREE.Vector3()).length() * 0.5;
    const fovRad = (camera.fov * Math.PI) / 180;
    const dist = (radius / Math.sin(fovRad / 2)) * 0.92;

    const az = (yawDeg * Math.PI) / 180;
    const el = (pitchDeg * Math.PI) / 180;
    camera.position.set(
      dist * Math.cos(el) * Math.sin(az),
      dist * Math.sin(el),
      dist * Math.cos(el) * Math.cos(az)
    );
    initialCamPos = camera.position.clone();
    initialTarget.set(0, 0, 0);
    controls.target.copy(initialTarget);
    camera.near = Math.max(0.01, dist * 0.02);
    camera.far = dist * 20;
    camera.updateProjectionMatrix();
    controls.minDistance = dist * 0.35;
    controls.maxDistance = dist * 3.5;
    controls.update();
  }

  let plateNode = null;
  let plateRestY = 0;

  const loader = new GLTFLoader();
  loader.setDRACOLoader(getDracoLoader());
  loader.load(
    modelUrl,
    (gltf) => {
      if (disposed) return;
      modelRoot = gltf.scene;

      // Normalize huge raw KiCad mm/meter exports if necessary
      const rawBox = new THREE.Box3().setFromObject(modelRoot);
      const maxExtent = Math.max(...rawBox.getSize(new THREE.Vector3()).toArray());
      if (maxExtent > 20) {
        const s = 4.0 / maxExtent;
        modelRoot.scale.setScalar(s);
      } else if (maxExtent < 0.5 && maxExtent > 0) {
        const s = 4.0 / maxExtent;
        modelRoot.scale.setScalar(s);
      }

      modelRoot.traverse((child) => {
        if (child.name === "switch_plate") {
          plateNode = child;
          plateRestY = child.position.y;
          if (!exploded) child.position.y = 0.06;
        }
      });

      scene.add(modelRoot);
      frameModel(modelRoot);
      if (onLoad) onLoad({ hasExplode: Boolean(plateNode) });
    },
    undefined,
    (err) => {
      if (disposed) return;
      console.error("Failed to load 3D model:", modelUrl, err);
      if (onError) onError(err);
    }
  );

  const resizeObs = new ResizeObserver(() => {
    if (disposed) return;
    const nw = container.clientWidth;
    const nh = container.clientHeight;
    if (nw <= 0 || nh <= 0) return;
    camera.aspect = nw / nh;
    camera.updateProjectionMatrix();
    renderer.setSize(nw, nh, false);
  });
  resizeObs.observe(container);

  const io = new IntersectionObserver(
    (entries) => {
      isVisible = entries.some((e) => e.isIntersecting);
    },
    { threshold: 0.05 }
  );
  io.observe(container);

  const animate = () => {
    if (disposed) return;
    rafId = requestAnimationFrame(animate);
    if (!isVisible) return;
    controls.update();
    renderer.render(scene, camera);
  };
  animate();

  return {
    resetView() {
      if (!initialCamPos) return;
      camera.position.copy(initialCamPos);
      controls.target.copy(initialTarget);
      controls.update();
    },
    toggleAutoRotate() {
      controls.autoRotate = !controls.autoRotate;
      return controls.autoRotate;
    },
    setExploded(isExploded) {
      if (!plateNode) return;
      plateNode.position.y = isExploded ? plateRestY : 0.06;
    },
    dispose() {
      disposed = true;
      if (rafId) cancelAnimationFrame(rafId);
      controls.removeEventListener("start", stopAutoOnInteract);
      controls.dispose();
      resizeObs.disconnect();
      io.disconnect();
      if (modelRoot) {
        modelRoot.traverse((obj) => {
          if (obj.geometry) obj.geometry.dispose();
          if (obj.material) {
            const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
            mats.forEach((m) => m.dispose());
          }
        });
      }
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    },
  };
}
