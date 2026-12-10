import React from 'react';
import { createPortal } from 'react-dom';
import { PreviewFitContext, PreviewToolbarContext, PreviewTools } from './FilePreviewDialog.tsx';
import { PdfViewer } from './PdfViewer.tsx';
import { ZoomableImage } from './ZoomableImage.tsx';
import { PreviewZoomControls, stepPreviewZoom, type ZoomDirection } from './PreviewZoomControls.tsx';
import { CommandButton, Select } from './CommandControls.tsx';
import type { Object3D } from 'three';
import type { StepMesh } from './step-mesh.ts';

import { archiveKind } from './archive.ts';
const LazyArchivePreview = React.lazy(() => import('./ArchivePreview.tsx').then(module => ({ default: module.ArchivePreview })));
const LazyDocx = React.lazy(() => import('./OfficePreview.tsx').then(module => ({ default: module.DocxPreview })));
const LazySheet = React.lazy(() => import('./OfficePreview.tsx').then(module => ({ default: module.SheetPreview })));
const LazyConverted = React.lazy(() => import('./OfficePreview.tsx').then(module => ({ default: module.ConvertedPreview })));
const DOM_FORMATS: PreviewFormat[] = ['pdf', 'svg', 'archive', 'docx', 'sheet', 'converted'];

export type PreviewFormat = 'svg' | 'pdf' | 'stl' | '3mf' | 'step' | 'blend' | 'kicad_pcb' | 'kicad_sch' | 'archive' | 'docx' | 'sheet' | 'converted';
export function previewFormat(name: string): PreviewFormat | undefined {
  if (archiveKind(name)) return 'archive';
  const extension = name.toLowerCase().split('.').pop();
  if (extension === 'step' || extension === 'stp') return 'step';
  if (extension === 'docx') return 'docx';
  if (extension === 'xlsx' || extension === 'xls') return 'sheet';
  if (extension === 'doc' || extension === 'rtf') return 'converted';
  return extension === 'svg' || extension === 'pdf' || extension === 'stl' || extension === '3mf' || extension === 'blend' || extension === 'kicad_pcb' || extension === 'kicad_sch' ? extension : undefined;
}

function SvgPreview({ blob, name, sessionId }: { blob: Blob; name: string; sessionId?: string }) {
  const [url, setUrl] = React.useState('');
  React.useEffect(() => { const next = URL.createObjectURL(new Blob([blob], { type: 'image/svg+xml' })); setUrl(next); return () => URL.revokeObjectURL(next); }, [blob]);
  return url ? <ZoomableImage src={url} alt={`${name} SVG preview`} sessionId={sessionId} /> : null;
}
export function FormatPreview({ format, blob, name, pdfUrl, sessionId }: { format: PreviewFormat; blob: Blob; name: string; pdfUrl?: string; sessionId?: string }) {
  const container = React.useRef<HTMLDivElement>(null); const toolbar = React.useContext(PreviewToolbarContext); const reportFit = React.useContext(PreviewFitContext);
  const modelControls = React.useRef<{ stepZoom: (direction: ZoomDirection) => void; setScale: (scale: number) => void; fit: () => void; actual: () => void; snap: (view: 'iso' | 'front' | 'top' | 'right') => void; flip: () => void; toggleGrid: (visible: boolean) => void } | undefined>(undefined);
  const [modelReady, setModelReady] = React.useState(false);
  const [modelScale, setModelScale] = React.useState(1);
  const [showGrid, setShowGrid] = React.useState(true);
  const [gridLegend, setGridLegend] = React.useState('');
  const [error, setError] = React.useState(''); const [attempt, setAttempt] = React.useState(0); const [generation, setGeneration] = React.useState(0);
  React.useEffect(() => { setAttempt(0); }, [blob, format, name]);
  React.useEffect(() => { if (format !== 'pdf' && format !== 'svg' && format !== 'archive' && format !== 'converted') reportFit?.(false); }, [format, reportFit]);
  React.useEffect(() => {
    let disposed = false;
    let cleanup: (() => void) | undefined; let retryTimer: ReturnType<typeof setTimeout> | undefined;
    setError(''); setModelReady(false); setShowGrid(true); setGridLegend(''); modelControls.current = undefined;
    const element = container.current!;
    if (!element || DOM_FORMATS.includes(format)) return;
    async function render() {
      if (format === 'kicad_pcb' || format === 'kicad_sch') {
        const text = await blob.text();
        const viewerModule = '/assets/kicanvas-b031159.js';
        await import(/* @vite-ignore */ viewerModule);
        if (disposed) return;
        const viewer = document.createElement('kicanvas-embed');
        viewer.setAttribute('controls', 'full'); viewer.setAttribute('controlslist', 'nodownload');
        const source = document.createElement('kicanvas-source'); source.setAttribute('name', name); source.textContent = text;
        viewer.append(source); element.append(viewer);
      } else {
        const THREE = await import('three');
        const { OrbitControls } = await import('three/examples/jsm/controls/OrbitControls.js');
        const data = await blob.arrayBuffer(); if (disposed) return;
        let model: Object3D;
        if (format === 'step') {
          const worker = new Worker(new URL('./step-worker.ts', import.meta.url), { type: 'module' });
          let timer: ReturnType<typeof setTimeout> | undefined;
          cleanup = () => { clearTimeout(timer); worker.terminate(); };
          const result = await new Promise<{ meshes?: StepMesh[]; error?: string }>((resolve, reject) => {
            timer = setTimeout(() => { worker.terminate(); reject(new Error('STEP preview timed out.')); }, 15000);
            worker.onmessage = event => { clearTimeout(timer); worker.terminate(); resolve(event.data); };
            worker.onerror = () => { clearTimeout(timer); worker.terminate(); reject(new Error('STEP preview failed.')); };
            worker.postMessage(data, [data]);
          });
          if (disposed) return;
          if (!result.meshes?.length) throw new Error(result.error || 'Invalid STEP file.');
          const group = new THREE.Group();
          for (const entry of result.meshes) {
            const geometry = new THREE.BufferGeometry(); geometry.setAttribute('position', new THREE.BufferAttribute(entry.positions, 3));
            geometry.setIndex(new THREE.BufferAttribute(entry.indices, 1));
            if (entry.normals) geometry.setAttribute('normal', new THREE.BufferAttribute(entry.normals, 3)); else geometry.computeVertexNormals();
            const color = entry.color ? new THREE.Color(...entry.color) : new THREE.Color(0x9cb5ce);
            const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color, roughness: 0.7 })); mesh.name = entry.name; group.add(mesh);
          }
          model = group;
        } else if (format === '3mf') {
          const { parse3mf } = await import('./three-mf.ts');
          model = await parse3mf(data);
          if (disposed) return;
        } else if (format === 'blend') {
          const worker = new Worker(new URL('./blend-worker.ts', import.meta.url), { type: 'module' });
          let timer: ReturnType<typeof setTimeout> | undefined;
          cleanup = () => { clearTimeout(timer); worker.terminate(); };
          const result = await new Promise<{ model?: object; error?: string }>((resolve, reject) => {
            timer = setTimeout(() => { worker.terminate(); reject(new Error('Blender preview timed out.')); }, 15000);
            worker.onmessage = event => { clearTimeout(timer); worker.terminate(); resolve(event.data); };
            worker.onerror = () => { clearTimeout(timer); worker.terminate(); reject(new Error('Blender preview failed.')); };
            worker.postMessage(data, [data]);
          });
          if (disposed) return;
          if (!result.model) throw new Error(result.error || 'Invalid Blender file.');
          model = new THREE.ObjectLoader().parse(result.model);
        } else {
          const { STLLoader } = await import('three/examples/jsm/loaders/STLLoader.js');
          if (disposed) return;
          if (data.byteLength < 84) throw new Error('Invalid STL');
          const header = new Uint8Array(data, 0, Math.min(10, data.byteLength));
          const isAscii = new TextDecoder().decode(header).includes('solid');
          const faces = new DataView(data).getUint32(80, true);
          if ((!isAscii || 84 + faces * 50 === data.byteLength) && (faces > 1_000_000 || 84 + faces * 50 !== data.byteLength)) throw new Error('Invalid or oversized STL');
          const geometry = new STLLoader().parse(data);
          if (geometry.attributes.position.count > 3_000_000) { geometry.dispose(); throw new Error('STL is too large.'); }
          geometry.computeVertexNormals();
          model = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: 0x9cb5ce, roughness: 0.7 }));
        }
        const bounds = new THREE.Box3().setFromObject(model); const size = bounds.getSize(new THREE.Vector3());
        const extent = Math.max(size.x, size.y, size.z);
        if (!Number.isFinite(extent) || extent <= 0) throw new Error('Model is empty or invalid.');
        const center = bounds.getCenter(new THREE.Vector3());
        const scene = new THREE.Scene(); scene.background = new THREE.Color(0x20242a);
        const gridSize = Math.max(extent * 60, 4000);
        const gridPlane = new THREE.Mesh(
          new THREE.PlaneGeometry(gridSize, gridSize),
          new THREE.ShaderMaterial({
            transparent: true,
            depthWrite: false,
            side: THREE.DoubleSide,
            uniforms: { uFade: { value: Math.max(extent * 6, 300) } },
            vertexShader: `varying vec3 vWorld; void main() { vec4 wp = modelMatrix * vec4(position, 1.0); vWorld = wp.xyz; gl_Position = projectionMatrix * viewMatrix * wp; }`,
            fragmentShader: `
              varying vec3 vWorld;
              uniform float uFade;
              float gridLine(vec2 coord, float stepSize) {
                vec2 p = coord / stepSize;
                vec2 g = abs(fract(p - 0.5) - 0.5) / max(fwidth(p), vec2(1e-5));
                return 1.0 - min(min(g.x, g.y), 1.0);
              }
              void main() {
                float d = length(vWorld.xy - cameraPosition.xy);
                float fade = 1.0 - smoothstep(uFade * 0.25, uFade, d);
                if (fade <= 0.002) discard;
                float mmPx = length(fwidth(vWorld.xy));
                float minorFade = 1.0 - smoothstep(0.28, 0.75, mmPx);
                float minor = gridLine(vWorld.xy, 1.0) * 0.16 * minorFade;
                float major = gridLine(vWorld.xy, 10.0) * 0.19;
                float dec = gridLine(vWorld.xy, 100.0) * 0.25;
                vec2 axisW = abs(vWorld.xy) / max(fwidth(vWorld.xy), vec2(1e-5));
                float xAxis = 1.0 - min(axisW.y, 1.0);
                float yAxis = 1.0 - min(axisW.x, 1.0);
                vec3 color = vec3(0.62, 0.72, 0.82);
                float alpha = max(max(minor, major), dec);
                if (xAxis > 0.05) { color = mix(color, vec3(0.94, 0.39, 0.39), xAxis); alpha = max(alpha, xAxis * 0.48); }
                if (yAxis > 0.05) { color = mix(color, vec3(0.36, 0.84, 0.47), yAxis); alpha = max(alpha, yAxis * 0.48); }
                float fill = 0.025;
                gl_FragColor = vec4(color, (max(alpha, fill)) * fade);
              }`,
          }),
        );
        const axisHeight = Math.max(extent * 4, 200);
        const verticalAxis = new THREE.Line(
          new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0, -axisHeight), new THREE.Vector3(0, 0, axisHeight)]),
          new THREE.LineBasicMaterial({ color: 0x5ca8ff, transparent: true, opacity: 0.48, depthWrite: false }),
        );
        scene.add(gridPlane, verticalAxis);
        setGridLegend('Grid: 1 cm / 1 mm');
        const initialTarget = center.clone();
        const camera = new THREE.PerspectiveCamera(45, 1, extent / 1000, Math.max(extent * 100, 4000));
        camera.up.set(0, 0, 1);
        camera.position.set(center.x + extent * 1.6, center.y - extent * 1.6, center.z + extent * 1.2);
        const renderer = new THREE.WebGLRenderer({ antialias: true }); renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
        const hemi = new THREE.HemisphereLight(0xffffff, 0x444444, 2); hemi.position.set(0, 0, 1);
        const light = new THREE.DirectionalLight(0xffffff, 2); light.position.set(1, -2, 3);
        scene.add(model, hemi, light);
        const controls = new OrbitControls(camera, renderer.domElement); controls.enableDamping = true;
        controls.target.copy(initialTarget);
        const initialPosition = camera.position.clone(); controls.minDistance = Math.min(extent * .05, 1); controls.maxDistance = Math.max(extent * 50, 2000);
        const actualDistance = () => {
          const heightPx = element.clientHeight || Math.max(300, Math.min(600, window.innerHeight * 0.65));
          const visibleMm = heightPx * 25.4 / 96;
          return visibleMm / (2 * Math.tan((camera.fov * Math.PI / 180) / 2));
        };
        let reportedPct = -1;
        const syncScale = () => {
          const dist = camera.position.distanceTo(controls.target);
          if (!dist) return;
          const scale = actualDistance() / dist;
          const pct = Math.round(scale * 100);
          if (pct !== reportedPct) { reportedPct = pct; setModelScale(scale); }
        };
        const snapDirections: Record<'iso' | 'front' | 'top' | 'right', [number, number, number]> = {
          iso: [1, -1, 1],
          front: [0, -1, 0],
          top: [0, -1e-4, 1],
          right: [1, 0, 0],
        };
        const setDistance = (distance: number) => {
          const offset = camera.position.clone().sub(controls.target);
          if (offset.lengthSq() === 0) offset.set(1, -1, 1);
          const clamped = Math.max(controls.minDistance, Math.min(controls.maxDistance, distance));
          camera.position.copy(controls.target).add(offset.setLength(clamped));
          controls.update(); syncScale();
        };
        modelControls.current = {
          stepZoom: direction => {
            const actual = actualDistance();
            const scale = actual / camera.position.distanceTo(controls.target);
            setDistance(actual / stepPreviewZoom(scale, direction));
          },
          setScale: scale => { if (scale > 0) setDistance(actualDistance() / scale); },
          fit: () => { camera.up.set(0, 0, 1); camera.position.copy(initialPosition); controls.target.copy(initialTarget); controls.update(); syncScale(); },
          actual: () => setDistance(actualDistance()),
          snap: view => { const distance = Math.max(controls.minDistance, Math.min(controls.maxDistance, camera.position.distanceTo(controls.target) || initialPosition.distanceTo(initialTarget))); const direction = new THREE.Vector3(...snapDirections[view]).normalize(); camera.up.set(0, 0, 1); controls.target.copy(initialTarget); camera.position.copy(initialTarget).addScaledVector(direction, distance); controls.update(); syncScale(); },
          flip: () => { const offset = camera.position.clone().sub(controls.target); if (offset.lengthSq() === 0) return; offset.negate(); if (Math.abs(offset.x) < 1e-6 && Math.abs(offset.y) < 1e-6) offset.y = offset.z >= 0 ? -1e-4 * offset.length() : 1e-4 * offset.length(); camera.position.copy(controls.target).add(offset); controls.update(); syncScale(); },
          toggleGrid: visible => { gridPlane.visible = visible; verticalAxis.visible = visible; },
        }; setModelReady(true);
        element.append(renderer.domElement);
        const ns = 'http://www.w3.org/2000/svg';
        const svg = document.createElementNS(ns, 'svg');
        svg.setAttribute('class', 'model-compass'); svg.setAttribute('viewBox', '0 0 64 64'); svg.setAttribute('aria-hidden', 'true');
        const ring = document.createElementNS(ns, 'circle'); ring.setAttribute('cx', '32'); ring.setAttribute('cy', '32'); ring.setAttribute('r', '28'); ring.setAttribute('class', 'model-compass-ring'); svg.append(ring);
        const axisDefs = [
          { label: 'X', color: '#f06464', vec: new THREE.Vector3(1, 0, 0), positive: true },
          { label: 'Y', color: '#5bd678', vec: new THREE.Vector3(0, 1, 0), positive: true },
          { label: 'Z', color: '#5ca8ff', vec: new THREE.Vector3(0, 0, 1), positive: true },
          { label: '', color: '#f06464', vec: new THREE.Vector3(-1, 0, 0), positive: false },
          { label: '', color: '#5bd678', vec: new THREE.Vector3(0, -1, 0), positive: false },
          { label: '', color: '#5ca8ff', vec: new THREE.Vector3(0, 0, -1), positive: false },
        ].map(def => {
          const g = document.createElementNS(ns, 'g');
          const line = document.createElementNS(ns, 'line'); line.setAttribute('x1', '32'); line.setAttribute('y1', '32'); line.setAttribute('stroke', def.color); line.setAttribute('stroke-width', def.positive ? '2' : '1'); line.setAttribute('stroke-opacity', def.positive ? '0.9' : '0.35');
          const dot = document.createElementNS(ns, 'circle'); dot.setAttribute('r', def.positive ? '7' : '3.5'); dot.setAttribute('fill', def.positive ? def.color : 'rgba(20,24,30,.75)'); dot.setAttribute('stroke', def.color); dot.setAttribute('stroke-width', def.positive ? '0' : '1.25');
          g.append(line, dot);
          let text: SVGTextElement | undefined;
          if (def.positive) { text = document.createElementNS(ns, 'text'); text.textContent = def.label; text.setAttribute('text-anchor', 'middle'); text.setAttribute('dominant-baseline', 'central'); text.setAttribute('fill', '#11151a'); text.setAttribute('font-size', '8.5'); text.setAttribute('font-weight', '700'); g.append(text); }
          svg.append(g);
          return { ...def, g, line, dot, text, projected: new THREE.Vector3() };
        });
        element.append(svg);
        const invQuat = new THREE.Quaternion();
        const updateCompass = () => {
          invQuat.copy(camera.quaternion).invert();
          for (const axis of axisDefs) axis.projected.copy(axis.vec).applyQuaternion(invQuat);
          const ordered = [...axisDefs].sort((a, b) => a.projected.z - b.projected.z);
          for (const axis of ordered) {
            const x = 32 + axis.projected.x * 20;
            const y = 32 - axis.projected.y * 20;
            axis.line.setAttribute('x2', x.toFixed(1)); axis.line.setAttribute('y2', y.toFixed(1));
            axis.dot.setAttribute('cx', x.toFixed(1)); axis.dot.setAttribute('cy', y.toFixed(1));
            axis.text?.setAttribute('x', x.toFixed(1)); axis.text?.setAttribute('y', (y + 0.3).toFixed(1));
            axis.g.setAttribute('opacity', axis.projected.z < -0.15 ? (axis.positive ? '0.6' : '0.45') : '1');
            svg.append(axis.g);
          }
        };
        const onStart = () => element.classList.add('dragging');
        const onEnd = () => element.classList.remove('dragging');
        controls.addEventListener('start', onStart); controls.addEventListener('end', onEnd);
        let frame = 0; const resize = () => { const width = element.clientWidth || 600; const height = element.clientHeight || Math.max(300, Math.min(600, window.innerHeight * 0.65)); camera.aspect = width / height; camera.updateProjectionMatrix(); renderer.setSize(width, height); };
        resize(); window.addEventListener('resize', resize);
        const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(resize) : undefined;
        observer?.observe(element);
        const draw = () => { controls.update(); gridPlane.position.set(camera.position.x, camera.position.y, 0); (gridPlane.material as InstanceType<typeof THREE.ShaderMaterial>).uniforms.uFade.value = Math.max(extent * 6, camera.position.distanceTo(controls.target) * 3.5); syncScale(); updateCompass(); renderer.render(scene, camera); frame = requestAnimationFrame(draw); }; draw();
        cleanup = () => { modelControls.current = undefined; cancelAnimationFrame(frame); observer?.disconnect(); window.removeEventListener('resize', resize); controls.removeEventListener('start', onStart); controls.removeEventListener('end', onEnd); element.classList.remove('dragging'); controls.dispose(); gridPlane.geometry.dispose(); (gridPlane.material as InstanceType<typeof THREE.ShaderMaterial>).dispose(); verticalAxis.geometry.dispose(); (verticalAxis.material as InstanceType<typeof THREE.LineBasicMaterial>).dispose(); model.traverse(object => { if (object instanceof THREE.Mesh) { object.geometry.dispose(); for (const material of Array.isArray(object.material) ? object.material : [object.material]) { if ('map' in material && material.map instanceof THREE.Texture) material.map.dispose(); material.dispose(); } } }); renderer.dispose(); };
      }
    }
    void render().catch(error => { if (!disposed) {
      const message = error instanceof Error ? error.message : 'Unable to preview this file.';
      const retry = /timed?\s*out/i.test(message) && attempt < 3; const delay = 2 ** attempt;
      setError(`${message} ${retry ? `Retrying in ${delay} ${delay === 1 ? 'second' : 'seconds'} (${attempt + 1}/3).` : 'Download it to open it.'}`);
      if (retry) retryTimer = setTimeout(() => { setAttempt(value => value + 1); setGeneration(value => value + 1); }, delay * 1000);
    } });
    return () => { disposed = true; clearTimeout(retryTimer); cleanup?.(); element.replaceChildren(); };
  }, [format, blob, name, generation]);
  if (format === 'pdf') return <PdfViewer blob={blob} name={name} url={pdfUrl} />;
  if (format === 'svg') return <SvgPreview blob={blob} name={name} sessionId={sessionId} />;
  if (format === 'docx' || format === 'sheet' || format === 'converted') {
    const Viewer = format === 'docx' ? LazyDocx : format === 'sheet' ? LazySheet : LazyConverted;
    return <React.Suspense fallback={<p role="status">Loading preview…</p>}><Viewer blob={blob} name={name} /></React.Suspense>;
  }
  if (format === 'archive') return <React.Suspense fallback={<p role="status">Loading archive preview…</p>}><LazyArchivePreview blob={blob} name={name} /></React.Suspense>;
  const zoomPresets = [25, 50, 75, 100, 150, 200, 300, 400];
  const currentPct = Math.max(1, Math.round(modelScale * 100));
  return <>{toolbar && modelReady && createPortal(<div className="model-toolbar"><PreviewZoomControls label="3D model zoom" scale={modelScale} zoomOut={() => modelControls.current?.stepZoom(-1)} zoomIn={() => modelControls.current?.stepZoom(1)} fit={() => modelControls.current?.fit()} actual={() => modelControls.current?.actual()}><Select size="sm" aria-label="3D model zoom level" title="Zoom level (relative to 1:1 mm)" value={String(currentPct)} onChange={event => modelControls.current?.setScale(Number(event.target.value) / 100)} options={[...(zoomPresets.includes(currentPct) ? [] : [currentPct]), ...zoomPresets].map(pct => ({ value: String(pct), label: `${pct}%` }))} /></PreviewZoomControls><div className="preview-controls" role="group" aria-label="3D model views"><CommandButton variant="ghost" size="sm" title="Isometric view" onClick={() => modelControls.current?.snap('iso')}>Iso</CommandButton><CommandButton variant="ghost" size="sm" title="Front view (XZ plane)" onClick={() => modelControls.current?.snap('front')}>Front</CommandButton><CommandButton variant="ghost" size="sm" title="Top view (XY plane)" onClick={() => modelControls.current?.snap('top')}>Top</CommandButton><CommandButton variant="ghost" size="sm" title="Right view (YZ plane)" onClick={() => modelControls.current?.snap('right')}>Right</CommandButton><CommandButton variant="ghost" size="sm" title="Flip current view 180°" onClick={() => modelControls.current?.flip()}>Flip</CommandButton><CommandButton variant="ghost" size="sm" aria-pressed={showGrid} title={showGrid ? 'Hide scale grid' : 'Show scale grid'} onClick={() => { const next = !showGrid; setShowGrid(next); modelControls.current?.toggleGrid(next); }}>Grid</CommandButton></div></div>, toolbar)}<div className="format-preview-stage"><div ref={container} className="format-preview" aria-label={`${format.toUpperCase()} preview`} />{modelReady && showGrid && gridLegend && <span className="model-scale-legend" aria-hidden="true">{gridLegend}</span>}</div>{error && <><p role="status">{error}</p><PreviewTools><CommandButton size="sm" onClick={() => { setAttempt(0); setGeneration(value => value + 1); }}>Try again</CommandButton></PreviewTools></>}</>;
}
