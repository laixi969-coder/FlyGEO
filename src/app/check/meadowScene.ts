import {
  BufferGeometry,
  DoubleSide,
  Float32BufferAttribute,
  MathUtils,
  Mesh,
  MeshBasicMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  Scene,
  ShaderMaterial,
  SRGBColorSpace,
  Texture,
  WebGLRenderer,
} from "three";

const CYCLE_MS = 11000;
const PUSH_FRACTION = 0.68;

// Project the meadow onto the ground. The sky and mountain ridge sit far
// behind the sculpture (10 units), while the nearest stems are 4.4 units away.
function landscape(map: Texture) {
  const geometry = new PlaneGeometry(1, 1, 1, 160);
  const { position, uv } = geometry.attributes;
  for (let i = 0; i < position.count; i++) {
    const y = 1 - uv.getY(i);
    const ground = 2.2 / Math.max(0.1, y - 0.5);
    const distance = MathUtils.lerp(72, ground, MathUtils.smoothstep(y, 0.59, 0.7));
    position.setXYZ(i, (uv.getX(i) - 0.71) * distance, (0.5 - y) * distance, -distance);
  }
  // Project from the original camera in homogeneous coordinates. Otherwise
  // interpolating UVs across long, receding triangles smears the grass.
  const material = new ShaderMaterial({
    uniforms: { meadow: { value: map } },
    depthWrite: false,
    vertexShader: `
      varying vec3 photo;
      void main() {
        photo = vec3(uv, 1.0) * -position.z;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      varying vec3 photo;
      uniform sampler2D meadow;
      void main() {
        gl_FragColor = texture2DProj(meadow, photo);
        #include <colorspace_fragment>
      }`,
  });
  return new Mesh(geometry, material);
}

// The four rims are measured in pixels on the 1672 × 941 poster. Building
// the face, barrel and bore from them keeps the sunset reflections registered
// at the reference viewpoint, while the side walls have real depth in motion.
function mirrorRing() {
  const rim = (cx: number, cy: number, rx: number, ry: number, skew: number) => (angle: number) => ({
    x: cx + rx * Math.sin(angle) + skew * Math.cos(angle),
    y: cy - ry * Math.cos(angle),
  });
  const outside = rim(1140, 477, 275, 346, 27);
  const inside = rim(1125, 467, 198, 239, 14);
  const rearOutside = rim(1230, 469, 277, 319, 6);
  const rearInside = rim(1196, 473, 215, 224, 6);
  const geometry = new BufferGeometry();
  const positions: number[] = [],
    uvs: number[] = [],
    colors: number[] = [],
    indices: number[] = [];
  const steps = 160,
    bands = 8;
  for (const [start, end, back] of [
    [outside, inside, false],
    [outside, rearOutside, true],
    [inside, rearInside, true],
  ] as const) {
    const base = positions.length / 3;
    for (let i = 0; i <= steps; i++) {
      const angle = (2 * Math.PI * i) / steps;
      const a = start(angle),
        b = end(angle);
      for (let j = 0; j <= bands; j++) {
        const t = j / bands;
        const x = MathUtils.lerp(a.x, b.x, t),
          y = MathUtils.lerp(a.y, b.y, t);
        const d = 10 - ((back ? a.x : x) - 1186) * 0.002 + (back ? 0.85 * t : 0);
        positions.push(((x - 1186) * d) / 941, ((470 - y) * d) / 941, 10 - d);
        uvs.push(x / 1672, 1 - y / 941);
        // Blend the base into the backlit grass instead of a hard cut.
        colors.push(1, 1, 1, 1 - MathUtils.smoothstep(y, 665, 732));
        if (i && j) {
          const n = base + i * (bands + 1) + j;
          indices.push(n - bands - 2, n - 1, n, n - bands - 2, n, n - bands - 1);
        }
      }
    }
  }
  geometry.setIndex(indices);
  geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new Float32BufferAttribute(uvs, 2));
  geometry.setAttribute("color", new Float32BufferAttribute(colors, 4));
  return geometry;
}

function surface(image: HTMLImageElement) {
  const texture = new Texture(image);
  texture.colorSpace = SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

export function createMeadowScene(
  host: HTMLDivElement,
  poster: HTMLImageElement,
  field: HTMLImageElement,
  progress: HTMLSpanElement,
  onLost: () => void,
) {
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("webgl2", { antialias: true, alpha: false });
  if (!context) throw new Error("WebGL2 unavailable");
  const renderer = new WebGLRenderer({ canvas, context });
  const scene = new Scene();
  const camera = new PerspectiveCamera(MathUtils.radToDeg(2 * Math.atan(0.5)), 1, 0.1, 100);
  const meadowTexture = surface(field);
  const meadow = landscape(meadowTexture);
  const ring = new Mesh(
    mirrorRing(),
    new MeshBasicMaterial({
      map: surface(poster),
      side: DoubleSide,
      transparent: true,
      vertexColors: true,
    }),
  );
  scene.add(meadow, ring);

  let phase = 0.35;
  let request = 0,
    last = 0;
  let ratioLimit = 2,
    slowFrames = 0;
  function render() {
    // Accelerate from the wide shot, linger at the closest point and ease
    // back along a shallow arc. Velocity matches across the loop boundary.
    const t = phase < PUSH_FRACTION ? phase / PUSH_FRACTION : (1 - phase) / (1 - PUSH_FRACTION);
    const travel = MathUtils.smoothstep(t, 0, 1);
    camera.position.set(0.13 * Math.sin(phase * Math.PI * 2), 0.06 * travel, -2.8 * travel);
    renderer.render(scene, camera);
    progress.style.transform = `scaleX(${travel})`;
  }
  function resize() {
    const w = Math.max(host.clientWidth, 1),
      h = Math.max(host.clientHeight, 1);
    const aspect = w / h;
    const portrait = getComputedStyle(host).getPropertyValue("--portrait").trim() === "1";
    const center = portrait ? 0.54 : 0.71;
    camera.setViewOffset(w, h, (0.5 - center) * w, 0, w, h);
    meadow.scale.x = Math.max(1.78, aspect * (portrait ? 1.61 : 1.02));
    const scale = portrait ? Math.min(h < 480 ? 0.56 : 0.7, aspect * 0.84) : Math.min(0.82, aspect * 0.47);
    ring.scale.setScalar(scale);
    ring.position.set(0, 2.4 * scale - 2.14, -10);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, ratioLimit, Math.sqrt(3000000 / (w * h))));
    renderer.setSize(w, h, false);
    render();
  }
  function frame(now: number) {
    const elapsed = last ? now - last : 0;
    last = now;
    phase = (phase + Math.min(elapsed, 80) / CYCLE_MS) % 1;
    slowFrames = elapsed > 21 ? slowFrames + 1 : 0;
    if (slowFrames >= 30 && renderer.getPixelRatio() > 0.85) {
      ratioLimit = Math.max(0.85, renderer.getPixelRatio() * 0.75);
      slowFrames = 0;
      resize();
    } else {
      render();
    }
    request = requestAnimationFrame(frame);
  }
  function play(active: boolean) {
    cancelAnimationFrame(request);
    last = 0;
    if (active) request = requestAnimationFrame(frame);
  }
  function contextLost() {
    play(false);
    onLost();
  }
  const observer = new ResizeObserver(resize);
  resize();
  observer.observe(host);
  canvas.addEventListener("webglcontextlost", contextLost);
  host.appendChild(canvas);
  return {
    play,
    dispose() {
      play(false);
      observer.disconnect();
      canvas.removeEventListener("webglcontextlost", contextLost);
      canvas.remove();
      meadowTexture.dispose();
      ring.material.map?.dispose();
      for (const mesh of [meadow, ring]) {
        mesh.geometry.dispose();
        mesh.material.dispose();
      }
      renderer.dispose();
    },
  };
}
