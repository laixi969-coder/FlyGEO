"use client";

import { useEffect, useRef } from "react";

interface OpticalSignalFieldProps {
  className?: string;
  /** "light" renders crisp deep-teal & mist particles for bright photography; "dark" renders luminous pale-celadon particles for dark panels. */
  tone?: "light" | "dark";
}

export function OpticalSignalField({ className, tone = "light" }: OpticalSignalFieldProps) {
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let cancelled = false;
    let rafId = 0;
    let cleanup: (() => void) | undefined;

    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const finePointer = window.matchMedia("(hover: hover) and (pointer: fine)").matches;

    import("three")
      .then((THREE) => {
        if (cancelled || !container) return;

        let renderer: InstanceType<typeof THREE.WebGLRenderer>;
        try {
          renderer = new THREE.WebGLRenderer({
            antialias: true,
            alpha: true,
            powerPreference: "high-performance",
          });
        } catch {
          // Graceful progressive enhancement when WebGL context is unavailable.
          return;
        }

        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const width = Math.max(container.clientWidth, 1);
        const height = Math.max(container.clientHeight, 1);

        renderer.setPixelRatio(dpr);
        renderer.setSize(width, height, false);
        renderer.outputColorSpace = THREE.SRGBColorSpace;
        renderer.toneMapping = THREE.ACESFilmicToneMapping;
        renderer.toneMappingExposure = 1.05;
        renderer.domElement.style.width = "100%";
        renderer.domElement.style.height = "100%";
        renderer.domElement.style.display = "block";
        container.appendChild(renderer.domElement);

        const scene = new THREE.Scene();
        const camera = new THREE.PerspectiveCamera(42, width / height, 0.1, 120);
        camera.position.set(0, 0.35, 11.5);

        const rig = new THREE.Group();
        rig.position.set(0, 0.55, 0);
        scene.add(rig);

        const isLight = tone === "light";
        const primaryHex = isLight ? 0x0f766e : 0x7be0d1;
        const secondaryHex = isLight ? 0x1e4d45 : 0xcdf7ef;
        const highlightHex = isLight ? 0xffffff : 0xe9fffb;

        const disposables: Array<{ dispose: () => void }> = [];

        // 1. Concentric tilted 3D orbital signal rings (architectural optical precision)
        const ringSpecs = [
          { radius: 3.1, tiltX: 1.16, tiltY: 0.26, opacity: isLight ? 0.34 : 0.32, color: primaryHex },
          { radius: 4.65, tiltX: 1.24, tiltY: -0.2, opacity: isLight ? 0.24 : 0.24, color: secondaryHex },
          { radius: 6.35, tiltX: 1.1, tiltY: 0.34, opacity: isLight ? 0.16 : 0.16, color: primaryHex },
        ];

        const ringGroups: InstanceType<typeof THREE.Group>[] = [];
        for (const spec of ringSpecs) {
          const segments = 128;
          const pts: InstanceType<typeof THREE.Vector3>[] = [];
          for (let i = 0; i < segments; i++) {
            const theta = (i / segments) * Math.PI * 2;
            pts.push(new THREE.Vector3(Math.cos(theta) * spec.radius, Math.sin(theta) * spec.radius, 0));
          }
          const ringGeo = new THREE.BufferGeometry().setFromPoints(pts);
          const ringMat = new THREE.LineBasicMaterial({
            color: spec.color,
            transparent: true,
            opacity: spec.opacity,
          });
          disposables.push(ringGeo, ringMat);
          const group = new THREE.Group();
          group.rotation.x = spec.tiltX;
          group.rotation.y = spec.tiltY;
          group.add(new THREE.LineLoop(ringGeo, ringMat));
          rig.add(group);
          ringGroups.push(group);
        }

        // 2. Orbiting beacon nodes gliding along the 3D rings
        const beaconData = [
          { group: ringGroups[0], radius: 3.1, phase: 0.4, speed: 0.52, size: 0.09 },
          { group: ringGroups[0], radius: 3.1, phase: 3.55, speed: 0.52, size: 0.075 },
          { group: ringGroups[1], radius: 4.65, phase: 1.25, speed: -0.36, size: 0.095 },
          { group: ringGroups[1], radius: 4.65, phase: 4.4, speed: -0.36, size: 0.075 },
          { group: ringGroups[2], radius: 6.35, phase: 2.1, speed: 0.24, size: 0.09 },
        ];
        const beaconGeo = new THREE.SphereGeometry(1, 14, 14);
        const beaconMat = new THREE.MeshBasicMaterial({
          color: primaryHex,
          transparent: true,
          opacity: isLight ? 0.62 : 0.85,
        });
        const haloGeo = new THREE.RingGeometry(1.5, 2.2, 24);
        const haloMat = new THREE.MeshBasicMaterial({
          color: highlightHex,
          transparent: true,
          opacity: isLight ? 0.55 : 0.35,
          side: THREE.DoubleSide,
        });
        disposables.push(beaconGeo, beaconMat, haloGeo, haloMat);

        const beacons = beaconData.map((b) => {
          const holder = new THREE.Group();
          const dot = new THREE.Mesh(beaconGeo, beaconMat);
          dot.scale.setScalar(b.size);
          const halo = new THREE.Mesh(haloGeo, haloMat);
          halo.scale.setScalar(b.size);
          holder.add(dot, halo);
          b.group.add(holder);
          return { ...b, holder };
        });

        // 3. Depth-layered atmospheric optical dust & signal motes (GLSL ShaderMaterial)
        const COUNT = 210;
        const positions = new Float32Array(COUNT * 3);
        const scales = new Float32Array(COUNT);
        const seeds = new Float32Array(COUNT);
        const mixes = new Float32Array(COUNT);

        for (let i = 0; i < COUNT; i++) {
          const spreadR = 1.6 + Math.pow(Math.random(), 0.72) * 8.2;
          const angle = Math.random() * Math.PI * 2;
          positions[i * 3] = Math.cos(angle) * spreadR;
          positions[i * 3 + 1] = (Math.random() - 0.42) * 5.2;
          positions[i * 3 + 2] = Math.sin(angle) * spreadR * 0.55 - 1.2;
          scales[i] = 0.7 + Math.random() * 1.9;
          seeds[i] = Math.random() * Math.PI * 2;
          mixes[i] = Math.random();
        }

        const particleGeo = new THREE.BufferGeometry();
        particleGeo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
        particleGeo.setAttribute("aScale", new THREE.BufferAttribute(scales, 1));
        particleGeo.setAttribute("aSeed", new THREE.BufferAttribute(seeds, 1));
        particleGeo.setAttribute("aMix", new THREE.BufferAttribute(mixes, 1));

        const particleMat = new THREE.ShaderMaterial({
          transparent: true,
          depthWrite: false,
          uniforms: {
            uTime: { value: 3.2 },
            uDpr: { value: dpr },
            uColorA: { value: new THREE.Color(primaryHex) },
            uColorB: { value: new THREE.Color(highlightHex) },
            uOpacity: { value: isLight ? 0.72 : 0.78 },
          },
          vertexShader: `
            uniform float uTime;
            uniform float uDpr;
            attribute float aScale;
            attribute float aSeed;
            attribute float aMix;
            varying float vMix;
            varying float vAlpha;

            void main() {
              vec3 pos = position;
              float angle = uTime * 0.045 + aSeed * 0.06;
              mat2 rot = mat2(cos(angle), -sin(angle), sin(angle), cos(angle));
              pos.xz = rot * pos.xz;
              pos.y += sin(uTime * 0.35 + aSeed) * 0.16;

              vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
              gl_PointSize = aScale * uDpr * (24.0 / max(-mvPosition.z, 2.0));
              gl_Position = projectionMatrix * mvPosition;

              vMix = aMix;
              vAlpha = smoothstep(18.0, 4.5, -mvPosition.z) * (0.45 + 0.55 * sin(uTime * 0.6 + aSeed));
            }
          `,
          fragmentShader: `
            uniform vec3 uColorA;
            uniform vec3 uColorB;
            uniform float uOpacity;
            varying float vMix;
            varying float vAlpha;

            void main() {
              float d = length(gl_PointCoord - vec2(0.5));
              if (d > 0.5) discard;
              float soft = pow(1.0 - d * 2.0, 1.75);
              vec3 color = mix(uColorA, uColorB, smoothstep(0.35, 0.85, vMix));
              gl_FragColor = vec4(color, soft * vAlpha * uOpacity);
            }
          `,
        });

        disposables.push(particleGeo, particleMat);
        const particles = new THREE.Points(particleGeo, particleMat);
        rig.add(particles);

        // Pointer parallax state (gated strictly on fine pointer devices)
        const pointerTarget = { x: 0, y: 0 };
        const pointerCurrent = { x: 0, y: 0 };

        const onPointerMove = (e: PointerEvent) => {
          const nx = (e.clientX / Math.max(window.innerWidth, 1)) * 2 - 1;
          const ny = (e.clientY / Math.max(window.innerHeight, 1)) * 2 - 1;
          pointerTarget.x = nx;
          pointerTarget.y = ny;
        };

        if (finePointer && !reduceMotion) {
          window.addEventListener("pointermove", onPointerMove, { passive: true });
        }

        // Resize observer for crisp retina scaling
        const resizeObserver = new ResizeObserver((entries) => {
          const entry = entries[0];
          if (!entry) return;
          const w = Math.max(Math.round(entry.contentRect.width), 1);
          const h = Math.max(Math.round(entry.contentRect.height), 1);
          const nextDpr = Math.min(window.devicePixelRatio || 1, 2);
          camera.aspect = w / h;
          camera.updateProjectionMatrix();
          renderer.setPixelRatio(nextDpr);
          renderer.setSize(w, h, false);
          particleMat.uniforms.uDpr.value = nextDpr;
          if (reduceMotion) {
            renderer.render(scene, camera);
          }
        });
        resizeObserver.observe(container);

        // Pause WebGL loop automatically when scrolled out of viewport
        let inView = true;
        const io = new IntersectionObserver(
          (entries) => {
            inView = entries[0]?.isIntersecting ?? true;
            if (inView && !reduceMotion && rafId === 0) {
              rafId = requestAnimationFrame(renderFrame);
            }
          },
          { threshold: 0.02 },
        );
        io.observe(container);

        const updateSceneAt = (elapsed: number) => {
          particleMat.uniforms.uTime.value = elapsed * 1.4;

          // Smooth camera dolly push-in & pull-back synchronized with the architectural backdrop
          camera.position.z = 11.4 - Math.sin(elapsed * 0.66) * 1.35;

          ringGroups[0].rotation.z = elapsed * 0.18;
          ringGroups[1].rotation.z = -elapsed * 0.12;
          ringGroups[2].rotation.z = elapsed * 0.08;

          for (const b of beacons) {
            const theta = b.phase + elapsed * b.speed;
            b.holder.position.set(Math.cos(theta) * b.radius, Math.sin(theta) * b.radius, 0);
            b.holder.lookAt(camera.position);
          }

          pointerCurrent.x += (pointerTarget.x - pointerCurrent.x) * 0.06;
          pointerCurrent.y += (pointerTarget.y - pointerCurrent.y) * 0.06;
          rig.rotation.y = pointerCurrent.x * 0.2;
          rig.rotation.x = pointerCurrent.y * 0.11;
        };

        const startTime = performance.now();

        const renderFrame = (now: number) => {
          if (cancelled) return;
          const elapsed = 3.2 + (now - startTime) * 0.001;
          updateSceneAt(elapsed);
          renderer.render(scene, camera);
          if (!reduceMotion && inView) {
            rafId = requestAnimationFrame(renderFrame);
          } else {
            rafId = 0;
          }
        };

        if (reduceMotion) {
          // Composed static still frame when reduced motion is requested
          updateSceneAt(3.2);
          renderer.render(scene, camera);
        } else {
          rafId = requestAnimationFrame(renderFrame);
        }

        cleanup = () => {
          if (rafId) cancelAnimationFrame(rafId);
          rafId = 0;
          io.disconnect();
          resizeObserver.disconnect();
          if (finePointer && !reduceMotion) {
            window.removeEventListener("pointermove", onPointerMove);
          }
          for (const item of disposables) item.dispose();
          renderer.dispose();
          renderer.domElement.remove();
        };
      })
      .catch(() => {
        // Silent fallback to the hero photograph if chunk fails to load.
      });

    return () => {
      cancelled = true;
      cleanup?.();
    };
  }, [tone]);

  return (
    <div
      ref={containerRef}
      aria-hidden="true"
      className={className}
    />
  );
}
