import {
  AdditiveBlending,
  BufferGeometry,
  DoubleSide,
  Float32BufferAttribute,
  MathUtils,
  Mesh,
  MeshBasicMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  Points,
  Scene,
  ShaderMaterial,
  SRGBColorSpace,
  Texture,
  WebGLRenderer,
} from "three";

const CYCLE_MS = 11000;
const PUSH_FRACTION = 0.68;

// Project the meadow onto the ground with real-time wind sway on the wheat/grass
// below the horizon, while keeping the sky, clouds and distant ridge rock-steady.
function landscape(map: Texture) {
  const geometry = new PlaneGeometry(1, 1, 1, 160);
  const { position, uv } = geometry.attributes;
  for (let i = 0; i < position.count; i++) {
    const y = 1 - uv.getY(i);
    const ground = 2.2 / Math.max(0.1, y - 0.5);
    const distance = MathUtils.lerp(72, ground, MathUtils.smoothstep(y, 0.59, 0.7));
    position.setXYZ(i, (uv.getX(i) - 0.71) * distance, (0.5 - y) * distance, -distance);
  }
  // Project from the original camera in homogeneous coordinates and layer
  // multi-octave traveling wind gusts strictly over the wheat/grass field.
  const material = new ShaderMaterial({
    uniforms: {
      meadow: { value: map },
      uTime: { value: 0 },
    },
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
      uniform float uTime;

      void main() {
        vec2 uv = photo.xy / max(photo.z, 0.0001);

        // Mask strictly below the mountain horizon (v = 0 is bottom, v = 1 is top in GL UV).
        // Horizon sits around v ≈ 0.36; foreground wheat stalks fill v = 0.0..0.34.
        float fieldMask = smoothstep(0.39, 0.24, uv.y);
        // Foreground stalks closer to the camera sway slightly wider than mid-field grass.
        float depthBoost = mix(0.55, 1.45, smoothstep(0.32, 0.02, uv.y));

        // Layered traveling wind gusts moving left-to-right across the meadow
        float gustA = sin(uv.x * 9.5 - uTime * 1.35 + uv.y * 5.0);
        float gustB = sin(uv.x * 23.0 - uTime * 2.15 - uv.y * 14.0) * 0.52;
        float stalkFlutter = sin(uv.x * 58.0 + uTime * 3.1 + uv.y * 28.0) * 0.22;
        float sway = (gustA + gustB + stalkFlutter) * fieldMask * depthBoost;

        vec2 swayedUv = uv;
        swayedUv.x = clamp(uv.x + sway * 0.0052, 0.001, 0.999);
        swayedUv.y = clamp(uv.y + abs(sway) * 0.0016 + gustB * fieldMask * 0.0009, 0.001, 0.999);

        vec4 color = texture2D(meadow, swayedUv);

        // Subtle sunlit golden shimmer when a wind wave tilts backlit wheat ears
        float shimmer = max(0.0, gustA * 0.6 + gustB * 0.4) * fieldMask * depthBoost;
        float luminance = dot(color.rgb, vec3(0.299, 0.587, 0.114));
        color.rgb += vec3(0.055, 0.036, 0.012) * shimmer * smoothstep(0.28, 0.78, luminance);

        gl_FragColor = color;
        #include <colorspace_fragment>
      }`,
  });
  return { mesh: new Mesh(geometry, material), material };
}

// Soft golden-hour backlit pollen/bokeh dust drifting gently in the breeze
function windMotes() {
  const count = 42;
  const positions = new Float32Array(count * 3);
  const scales = new Float32Array(count);
  const seeds = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    positions[i * 3] = (Math.random() - 0.5) * 16;
    positions[i * 3 + 1] = -2.4 + Math.random() * 3.4;
    positions[i * 3 + 2] = -3.8 - Math.random() * 7.2;
    scales[i] = 0.7 + Math.random() * 1.7;
    seeds[i] = Math.random() * Math.PI * 2;
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
  geometry.setAttribute("aScale", new Float32BufferAttribute(scales, 1));
  geometry.setAttribute("aSeed", new Float32BufferAttribute(seeds, 1));

  const material = new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uDpr: { value: Math.min(window.devicePixelRatio || 1, 2) },
    },
    vertexShader: `
      uniform float uTime;
      uniform float uDpr;
      attribute float aScale;
      attribute float aSeed;
      varying float vAlpha;

      void main() {
        vec3 p = position;
        // Drift lazily rightward on the golden-hour breeze and wrap seamlessly
        p.x = mod(p.x + uTime * (0.22 + fract(aSeed) * 0.14) + 8.0, 16.0) - 8.0;
        p.y += sin(uTime * 0.65 + aSeed) * 0.24;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_PointSize = aScale * uDpr * (18.0 / max(-mv.z, 1.8));
        gl_Position = projectionMatrix * mv;
        vAlpha = (0.28 + 0.42 * sin(uTime * 0.9 + aSeed * 1.7)) * smoothstep(13.0, 4.0, -mv.z);
      }`,
    fragmentShader: `
      varying float vAlpha;
      void main() {
        float d = length(gl_PointCoord - vec2(0.5));
        if (d > 0.5) discard;
        float glow = pow(1.0 - d * 2.0, 2.2);
        gl_FragColor = vec4(1.0, 0.86, 0.58, glow * vAlpha * 0.52);
      }`,
  });

  return { points: new Points(geometry, material), material };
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
  const { mesh: meadow, material: meadowMaterial } = landscape(meadowTexture);
  const { points: motes, material: motesMaterial } = windMotes();
  const ring = new Mesh(
    mirrorRing(),
    new MeshBasicMaterial({
      map: surface(poster),
      side: DoubleSide,
      transparent: true,
      vertexColors: true,
    }),
  );
  scene.add(meadow, ring, motes);

  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  let phase = 0.35;
  let windTime = 0;
  let request = 0,
    last = 0;
  let ratioLimit = 2,
    slowFrames = 0;
  function render() {
    // Accelerate from the wide shot, linger at the closest point and ease
    // back along a shallow arc. Velocity matches across the loop boundary.
    const t = phase < PUSH_FRACTION ? phase / PUSH_FRACTION : (1 - phase) / (1 - PUSH_FRACTION);
    const travel = MathUtils.smoothstep(t, 0, 1);
    meadowMaterial.uniforms.uTime.value = windTime;
    motesMaterial.uniforms.uTime.value = windTime;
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
    const dpr = Math.min(window.devicePixelRatio, ratioLimit, Math.sqrt(3000000 / (w * h)));
    renderer.setPixelRatio(dpr);
    motesMaterial.uniforms.uDpr.value = dpr;
    renderer.setSize(w, h, false);
    render();
  }
  function frame(now: number) {
    if (reducedMotion.matches) {
      request = 0;
      render();
      return;
    }
    const elapsed = last ? now - last : 0;
    last = now;
    const dt = Math.min(elapsed, 80);
    phase = (phase + dt / CYCLE_MS) % 1;
    windTime += dt * 0.001;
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
    request = 0;
    last = 0;
    if (active && !reducedMotion.matches) request = requestAnimationFrame(frame);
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
      motes.geometry.dispose();
      motesMaterial.dispose();
      for (const mesh of [meadow, ring]) {
        mesh.geometry.dispose();
        mesh.material.dispose();
      }
      renderer.dispose();
    },
  };
}
