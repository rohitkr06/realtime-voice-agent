'use client';

import { useEffect, useRef, useCallback, forwardRef, useImperativeHandle, useState } from 'react';
import * as THREE from 'three';
import type { VoiceState } from '../types';
import type { AudioFrame } from '../hooks/useAudioLevel';
import {
  ORB_NUMERIC_KEYS,
  DEFAULT_ENTER_RATE,
  resolveOrbRamp,
  resolveOrbState,
  type OrbNumericKey,
  type OrbRampKey,
} from '../orb-states';

// ─── Constants ──────────────────────────────────────────────────────────────
const POINT_SIZE    = 15; // slightly larger sprites keep the shell dense at the lower count
const LOOP_DURATION = 14;
const SPHERE_RADIUS = 2;

/**
 * How much room the camera leaves around the shell (see syncCamera). The
 * particle sphere therefore spans 1/SPHERE_FRAME of the shorter box edge, and
 * the DOM layers that have to sit *on* the shell inset by the remainder. Change
 * the framing and both follow.
 */
const SPHERE_FRAME = 1.75;

/** Inset that lands a DOM layer on the shell, plus an optional nudge inward. */
const shellInset = (extraPercent = 0) =>
  `${(((1 - 1 / SPHERE_FRAME) / 2) * 100 + extraPercent).toFixed(2)}%`;

const SHELL_INSET = shellInset();

/* Fractal noise. On the orb this is the reference's tactile grain; it is
   deliberately not mounted over the UI, where it reads as film stock. */
const NOISE_TEXTURE =
  `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='180' height='180'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.85' numOctaves='2' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E")`;

/* Annulus mask — the sweep is only visible in the band just inside the shell,
   which is what keeps it reading as a rotation of the surface rather than a
   pinwheel laid over the middle. The stops are mask alpha, not paint. */
const SWEEP_MASK =
  'radial-gradient(circle, transparent 50%, black 62%, black 88%, transparent 100%)';

const SWEEP_GRADIENT =
  'conic-gradient(from 0deg, transparent 0deg, var(--accent-veil) 78deg, var(--accent-veil-soft) 150deg, transparent 236deg)';

const SWEEP_ANIMATION = 'orbSpin 26s linear infinite';

// ─── Vertex Shader ───────────────────────────────────────────────────────────
const VERT = /* glsl */ `
  uniform float uTime, uLoopDuration, uNoiseAmp, uSize, uPixelRatio;
  uniform float uRotSpeed, uBreathAmp, uBreathSpeed, uAmpPulse;
  uniform float uConverge, uRipple, uAudio, uRotPhase;
  uniform float uBass, uMid, uTreble;
  attribute float aLayer, aTint, aSize;
  varying float vDepth, vDensity, vTint, vSize;

  vec4 permute(vec4 x){return mod(((x*34.)+1.)*x,289.);}
  vec4 taylorInvSqrt(vec4 r){return 1.79284291400159-.85373472095314*r;}
  float snoise(vec3 v){
    const vec2 C=vec2(1./6.,1./3.);const vec4 D=vec4(0.,.5,1.,2.);
    vec3 i=floor(v+dot(v,C.yyy));vec3 x0=v-i+dot(i,C.xxx);
    vec3 g=step(x0.yzx,x0.xyz);vec3 l=1.-g;
    vec3 i1=min(g.xyz,l.zxy);vec3 i2=max(g.xyz,l.zxy);
    vec3 x1=x0-i1+C.xxx;vec3 x2=x0-i2+2.*C.xxx;vec3 x3=x0-D.yyy;
    i=mod(i,289.);
    vec4 p=permute(permute(permute(i.z+vec4(0.,i1.z,i2.z,1.))+i.y+vec4(0.,i1.y,i2.y,1.))+i.x+vec4(0.,i1.x,i2.x,1.));
    float n_=1./7.;vec3 ns=n_*D.wyz-D.xzx;
    vec4 j=p-49.*floor(p*ns.z*ns.z);vec4 x_=floor(j*ns.z);vec4 y_=floor(j-7.*x_);
    vec4 x=x_*ns.x+ns.yyyy;vec4 y=y_*ns.x+ns.yyyy;vec4 h=1.-abs(x)-abs(y);
    vec4 b0=vec4(x.xy,y.xy);vec4 b1=vec4(x.zw,y.zw);
    vec4 s0=floor(b0)*2.+1.;vec4 s1=floor(b1)*2.+1.;vec4 sh=-step(h,vec4(0.));
    vec4 a0=b0.xzyw+s0.xzyw*sh.xxyy;vec4 a1=b1.xzyw+s1.xzyw*sh.zzww;
    vec3 p0=vec3(a0.xy,h.x);vec3 p1=vec3(a0.zw,h.y);vec3 p2=vec3(a1.xy,h.z);vec3 p3=vec3(a1.zw,h.w);
    vec4 norm=taylorInvSqrt(vec4(dot(p0,p0),dot(p1,p1),dot(p2,p2),dot(p3,p3)));
    p0*=norm.x;p1*=norm.y;p2*=norm.z;p3*=norm.w;
    vec4 m=max(.6-vec4(dot(x0,x0),dot(x1,x1),dot(x2,x2),dot(x3,x3)),0.);
    m=m*m;return 42.*dot(m*m,vec4(dot(p0,x0),dot(p1,x1),dot(p2,x2),dot(p3,x3)));
  }
  vec3 snoiseV(vec3 x){return vec3(snoise(x),snoise(vec3(x.y-19.1,x.z+33.4,x.x+5.2)),snoise(vec3(x.z+74.2,x.x-124.5,x.y+99.4)));}
  vec3 loopedNoise(vec3 p){
    float a=(uTime/uLoopDuration)*6.28318530718;
    return snoiseV(p)*cos(a)+snoiseV(p+vec3(41.13,82.23,113.75))*sin(a);
  }
  vec3 curlNoise(vec3 p){
    const float e=.01;
    vec3 dx=vec3(e,0,0),dy=vec3(0,e,0),dz=vec3(0,0,e);
    vec3 px0=loopedNoise(p-dx),px1=loopedNoise(p+dx);
    vec3 py0=loopedNoise(p-dy),py1=loopedNoise(p+dy);
    vec3 pz0=loopedNoise(p-dz),pz1=loopedNoise(p+dz);
    return vec3((py1.z-py0.z)-(pz1.y-pz0.y),(pz1.x-pz0.x)-(px1.z-px0.z),(px1.y-px0.y)-(py1.x-py0.x))/(2.*e);
  }
  mat3 rotY(float a){float s=sin(a),c=cos(a);return mat3(c,0,-s,0,1,0,s,0,c);}

  void main(){
    vec3 noiseIn=position*.6;
    float pulse=sin(uTime)*0.65+sin(uTime*1.7+1.3)*0.35;
    float amp=uNoiseAmp*(1.+uAmpPulse*pulse);
    // Base surface texture (idle/thinking turbulence — NOT audio-scaled).
    vec3 disp=curlNoise(noiseIn)*amp;

    vec3 nrm=normalize(position);

    // ── Audio → localized surface energy only ──────────────────────────────
    // Every term is a small displacement of individual particles; none scales
    // the whole radius. The sum is hard-clamped to a few % of the base radius
    // so loud input ripples the surface but never inflates the silhouette.
    vec3 aud=vec3(0.0);
    // Fine curl detail: mid formants + treble sibilance rippling the shell.
    float surf=uMid*0.6+uTreble*0.4;
    // A second curl field is ~36 noise samples per particle. surf is a uniform,
    // so the branch is coherent: idle/connecting/thinking (no audio) skip it.
    if(surf>0.001) aud+=curlNoise(noiseIn*1.8+uTime*0.55)*surf*0.42;
    // Travelling latitude wave along the normal, from level + mids.
    float wave=sin(nrm.y*7.0-uTime*4.2)*0.5+sin(nrm.y*11.0-uTime*2.7)*0.5;
    aud+=nrm*wave*(uAudio*0.40+uMid*0.45);
    // Slow bass swell — a gentle pulse through the surface (still local).
    aud+=nrm*uBass*0.22*sin(uTime*2.0);
    // High-frequency shimmer.
    aud+=nrm*sin(nrm.x*38.0+uTime*8.5)*uTreble*0.12;
    // Hard clamp: audio can move a particle at most 14% of the base radius —
    // clearly visible surface energy, but the silhouette still holds.
    float baseLen=length(position);
    float al=length(aud);
    float maxAud=baseLen*0.14;
    if(al>maxAud) aud*=maxAud/al;

    vec3 p=position+disp+aud;

    // Radial converge/expand — state-driven only (connecting), never audio.
    p*=1.-uConverge;

    // Breath: base breathing is part of the resting identity; audio nudges it a
    // little so a speaking orb visibly pulses without inflating.
    float breath=uBreathAmp*(1.+uAudio*0.18)*sin(uTime*uBreathSpeed);
    p*=1.+breath;

    p=rotY(uRotPhase)*p;
    vec4 mv=modelViewMatrix*vec4(p,1.);
    gl_Position=projectionMatrix*mv;
    gl_PointSize=uSize*uPixelRatio*aSize*(1./-mv.z);
    vDepth=-mv.z; vDensity=length(disp+aud); vTint=aTint; vSize=aSize;
  }
`;

// ─── Fragment Shader ─────────────────────────────────────────────────────────
const FRAG = /* glsl */ `
  precision highp float;
  uniform vec3 uColorBase, uColorAccent;
  uniform float uOpacity, uNear, uFar;
  varying float vDepth, vDensity, vTint, vSize;

  void main(){
    float d=length(gl_PointCoord-.5);
    if(d>.5) discard;
    float big=clamp((vSize-1.)/2.,0.,1.);
    float falloff=mix(7.5,3.2,big);
    float sprite=exp(-d*falloff);
    float depthFade=clamp((uFar-vDepth)/(uFar-uNear),0.,1.);
    depthFade=.22+.78*depthFade;
    float densityBoost=.42+.58*smoothstep(.04,.85,vDensity);
    vec3 col=mix(uColorBase,uColorAccent,vTint);
    float alpha=sprite*depthFade*densityBoost*uOpacity*mix(1.,.55,big);
    gl_FragColor=vec4(col,alpha);
  }
`;

// ─── Geometry helpers ────────────────────────────────────────────────────────
const PHI = Math.PI * (3.0 - Math.sqrt(5.0));

/**
 * Cheap, cacheable feature test — a throwaway canvas, never touching the real one.
 * A software rasteriser (hardware acceleration off, blocklisted driver, some
 * VMs) counts as no WebGL: it runs the per-particle curl-noise shader on the
 * CPU, which freezes the whole page, so the static disc is the better orb.
 */
let webglSupportCache: boolean | null = null;
function hasWebGL(): boolean {
  if (webglSupportCache !== null) return webglSupportCache;
  try {
    const canvas = document.createElement('canvas');
    const gl = (canvas.getContext('webgl2') || canvas.getContext('webgl')) as WebGLRenderingContext | null;
    const info = gl?.getExtension('WEBGL_debug_renderer_info');
    const rendererName = info ? String(gl!.getParameter(info.UNMASKED_RENDERER_WEBGL)) : '';
    webglSupportCache = Boolean(gl) && !/swiftshader|llvmpipe|software|basic render/i.test(rendererName);
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
  } catch {
    webglSupportCache = false;
  }
  return webglSupportCache;
}

/** Deterministic pseudo-random (no Math.random — same geometry every mount). */
function frand(seed: number): number {
  const s = Math.sin(seed * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
}

function buildGeometry(n: number) {
  const pos    = new Float32Array(n * 3);
  const aTint  = new Float32Array(n);
  const aSize  = new Float32Array(n);
  const aLayer = new Float32Array(n);

  for (let i = 0; i < n; i++) {
    const theta = Math.acos(1 - (i / n) * 2);
    const phi   = PHI * i;
    // Slight radial jitter so the surface has texture depth
    const r = SPHERE_RADIUS * (1 + (frand(i * 12.9898) - 0.5) * 0.035);
    const s = Math.sin(theta);
    pos[3*i]   = r * s * Math.cos(phi);
    pos[3*i+1] = r * s * Math.sin(phi);
    pos[3*i+2] = r * Math.cos(theta);

    aLayer[i] = 0.5;
    aTint[i]  = frand(i * 78.233 + 1.7) < 0.15 ? 1.0 : 0.0;

    const rnd2 = frand(i * 39.346 + 4.1);
    aSize[i]  = rnd2 < 0.12
      ? 2.2 + rnd2 * 6.0   // bokeh
      : 0.85 + rnd2 * 0.45; // normal
  }
  return { pos, aTint, aSize, aLayer };
}

/**
 * A resolved `color-mix()` serialises as `color(srgb r g b)`, which THREE's
 * parser does not accept — it warns once and leaves the colour at white. Most of
 * the ramp is a mix, so without this branch the whole orb renders white.
 */
const SRGB_TUPLE = /^color\(srgb\s+([\d.eE+-]+)\s+([\d.eE+-]+)\s+([\d.eE+-]+)/;

function toThreeColor(value: string): THREE.Color {
  const srgb = SRGB_TUPLE.exec(value);
  if (!srgb) return new THREE.Color(value);
  return new THREE.Color().setRGB(
    Number(srgb[1]),
    Number(srgb[2]),
    Number(srgb[3]),
    THREE.SRGBColorSpace,
  );
}

/**
 * The accent ramp as THREE colours, keyed by ramp slot, so the render loop reads
 * a lookup rather than the DOM on every frame. Rebuilt on a theme flip, which is
 * the only thing that moves the ramp underneath us.
 */
function buildRampColors(): Record<OrbRampKey, THREE.Color> {
  const resolved = resolveOrbRamp();
  const out = {} as Record<OrbRampKey, THREE.Color>;
  for (const key of Object.keys(resolved) as OrbRampKey[]) {
    out[key] = toThreeColor(resolved[key]);
  }
  return out;
}

// ─── CSS fallback orb ────────────────────────────────────────────────────────

/**
 * Per-state motion for the CSS orb: breath period (s), shimmer spin period
 * (s, 0 = still) and whether the live voice level drives its scale. Faster
 * reads as busier, so connecting and thinking visibly work instead of sitting
 * still — the old static disc made every state look frozen.
 */
const FALLBACK_MOTION: Record<VoiceState, { breathe: number; spin: number; audio: boolean }> = {
  idle:         { breathe: 4.5, spin: 16,  audio: false },
  connecting:   { breathe: 1.1, spin: 2.2, audio: false },
  listening:    { breathe: 3.2, spin: 9,   audio: true },
  thinking:     { breathe: 1.4, spin: 1.8, audio: false },
  speaking:     { breathe: 2.4, spin: 5,   audio: true },
  interrupted:  { breathe: 0.8, spin: 4,   audio: true },
  error:        { breathe: 0,   spin: 0,   audio: false },
  disconnected: { breathe: 0,   spin: 0,   audio: false },
};

/**
 * The orb without WebGL: a lit sphere (gradient), a shimmer band rotating
 * over it and a breath, all transform/opacity animations the compositor runs
 * even when the GPU is unavailable. Voice level scales it through one style
 * write per frame. Stills under prefers-reduced-motion.
 */
function FallbackOrb({
  state,
  audioRef,
  audioDataRef,
}: {
  state: VoiceState;
  audioRef: React.RefObject<number>;
  audioDataRef: React.RefObject<React.RefObject<AudioFrame | null> | undefined>;
}) {
  const levelRef = useRef<HTMLDivElement>(null);
  const motion = FALLBACK_MOTION[state] ?? FALLBACK_MOTION.idle;
  const reduceMotion =
    typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const error = state === 'error';

  useEffect(() => {
    if (!motion.audio || reduceMotion) {
      if (levelRef.current) levelRef.current.style.transform = '';
      return;
    }
    let raf = 0;
    let smoothed = 0;
    const tick = () => {
      raf = requestAnimationFrame(tick);
      const frame = audioDataRef.current?.current;
      const raw = Math.min(Math.max(frame ? frame.level : (audioRef.current ?? 0), 0), 1);
      smoothed += (raw - smoothed) * (raw > smoothed ? 0.3 : 0.08);
      if (levelRef.current) levelRef.current.style.transform = `scale(${1 + smoothed * 0.14})`;
    };
    tick();
    return () => cancelAnimationFrame(raf);
  }, [motion.audio, reduceMotion, audioRef, audioDataRef]);

  const tone = error
    ? 'radial-gradient(circle at 38% 32%, color-mix(in srgb, var(--status-error) 35%, white) 0%, var(--status-error) 58%, color-mix(in srgb, var(--status-error) 70%, black) 100%)'
    : 'radial-gradient(circle at 38% 32%, var(--accent-tint-1) 0%, var(--product-accent) 55%, var(--accent-shade-1) 100%)';

  return (
    <div aria-hidden className="absolute" style={{ inset: '18%' }}>
      <div ref={levelRef} className="absolute inset-0" style={{ willChange: 'transform' }}>
        <div
          className="absolute inset-0"
          style={{
            borderRadius: 'var(--radius-pill)',
            background: tone,
            opacity: state === 'disconnected' ? 0.45 : 1,
            animation:
              motion.breathe && !reduceMotion
                ? `orbBreathe ${motion.breathe}s ease-in-out infinite`
                : undefined,
            transition: 'background 300ms ease, opacity 300ms ease',
          }}
        />
        {/* Shimmer: a soft light band sweeping round the sphere. */}
        <div
          className="absolute inset-0 overflow-hidden"
          style={{ borderRadius: 'var(--radius-pill)' }}
        >
          <div
            className="absolute"
            style={{
              inset: '-20%',
              background:
                'conic-gradient(from 0deg, transparent 0deg, rgba(255,255,255,0.38) 50deg, transparent 120deg, transparent 220deg, rgba(255,255,255,0.18) 270deg, transparent 320deg)',
              mixBlendMode: 'soft-light',
              animation:
                motion.spin && !reduceMotion ? `orbSpin ${motion.spin}s linear infinite` : undefined,
            }}
          />
        </div>
      </div>
    </div>
  );
}

// ─── Public handle ───────────────────────────────────────────────────────────
export interface ParticleOrbHandle {
  /** Drive the visual state imperatively (bypasses React re-render). */
  setState: (state: VoiceState) => void;
  /** Feed a 0..1 audio level for reactive states (listening / speaking). */
  setAudioLevel: (level: number) => void;
}

interface ParticleOrbProps {
  /**
   * Maximum side length in CSS pixels. The orb shrinks below this on narrow
   * viewports so it never overflows its column. Default 320.
   */
  size?: number;
  /** Canonical voice state — drives every animation parameter. */
  state?: VoiceState;
  /** Live audio level 0..1. Only consumed by audio-reactive states. */
  audioLevel?: number;
  /**
   * Per-frame spectral audio data (level + bass/mid/treble). Read imperatively
   * every frame so speaking/listening motion follows the real voice. Takes
   * precedence over `audioLevel` when present.
   */
  audioData?: React.RefObject<AudioFrame | null>;
  className?: string;
}

export const ParticleOrb = forwardRef<ParticleOrbHandle, ParticleOrbProps>(
function ParticleOrb({ size = 320, state = 'idle', audioLevel = 0, audioData, className = '' }, ref) {
  const containerRef = useRef<HTMLDivElement>(null);
  const ringRef      = useRef<HTMLDivElement>(null);
  const sweepRef     = useRef<HTMLDivElement>(null);
  const stateRef     = useRef<VoiceState>(state);
  const audioRef     = useRef(audioLevel);
  const audioDataRef = useRef<React.RefObject<AudioFrame | null> | undefined>(audioData);
  const rafRef       = useRef<number>(0);
  // Force remount when html data-theme flips (source of truth for light/dark).
  const [themeTick, setThemeTick] = useState(0);
  // Static/no-WebGL fallback — never flips back to true once tripped, so a
  // renderer construction failure downgrades once, not on every re-render.
  const [fallback, setFallback] = useState(false);

  // Keep props in sync with the imperative refs the render loop reads.
  useEffect(() => { stateRef.current = state; }, [state]);
  useEffect(() => { audioRef.current = audioLevel; }, [audioLevel]);
  useEffect(() => { audioDataRef.current = audioData; }, [audioData]);

  useEffect(() => {
    const root = document.documentElement;
    const obs = new MutationObserver(() => {
      // Chrome will not repaint a *composited animated* element when only a
      // custom property feeding its gradient changes, and the sweep spins — so
      // a new --product-accent lands in the used value but never reaches the
      // screen. Restarting the animation forces the repaint. Flat colours are
      // unaffected, which is why nothing else here needs nudging.
      const sweep = sweepRef.current;
      if (sweep) {
        sweep.style.animationName = 'none';
        void sweep.offsetWidth;
        sweep.style.animationName = 'orbSpin';
      }
      setThemeTick((n) => n + 1);
    });
    obs.observe(root, { attributes: true, attributeFilter: ['data-theme'] });
    return () => obs.disconnect();
  }, []);

  const setState = useCallback((v: VoiceState) => { stateRef.current = v; }, []);
  const setAudioLevel = useCallback((v: number) => { audioRef.current = v; }, []);

  useImperativeHandle(ref, () => ({ setState, setAudioLevel }), [setState, setAudioLevel]);

  const htmlTheme = (): 'light' | 'dark' =>
    document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';

  useEffect(() => {
    const container = containerRef.current;
    if (!container || !hasWebGL()) {
      if (!hasWebGL()) setFallback(true);
      return;
    }

    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    // Every particle runs curl noise in the vertex shader each frame. At 90k
    // (and 2x DPR with MSAA) that saturated laptop GPUs, and a saturated GPU
    // stalls the whole page: CSS/motion fade-ins froze mid-way, so the
    // console looked stuck on load and on "Start talking".
    const PARTICLE_COUNT = window.matchMedia('(min-width:768px)').matches ? 24_000 : 12_000;
    const pr = Math.min(window.devicePixelRatio || 1, 1.5);
    const theme = htmlTheme();
    const lightTheme = theme === 'light';

    // ── Renderer ──────────────────────────────────────────────────────────
    let renderer: THREE.WebGLRenderer;
    try {
      // No MSAA: the sprites are soft-edged already, so it bought nothing visible.
      renderer = new THREE.WebGLRenderer({ antialias: false, alpha: true, powerPreference: 'high-performance' });
    } catch {
      // A browser can report WebGL support and still fail to create a
      // context (driver blocklist, exhausted contexts) — fall back the same
      // way an unsupported browser would rather than crash the page.
      setFallback(true);
      return;
    }
    renderer.setPixelRatio(pr);
    renderer.setClearColor(0x000000, 0);
    const canvas = renderer.domElement;
    // Chrome drops a context when the GPU hiccups or too many are alive, and
    // blocks WebGL for the page after repeated losses. The canvas then goes
    // blank inside the shell — a dead white disc that reads as a frozen call.
    // Switch to the CSS orb, and keep later mounts off WebGL for this page.
    const onContextLost = () => {
      cancelAnimationFrame(rafRef.current);
      webglSupportCache = false;
      setFallback(true);
    };
    canvas.addEventListener('webglcontextlost', onContextLost);
    canvas.style.display = 'block';
    canvas.style.width   = '100%';
    canvas.style.height  = '100%';
    canvas.style.background = 'transparent';
    container.appendChild(canvas);

    // ── Scene / Camera ────────────────────────────────────────────────────
    const scene  = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(35, 1, 0.1, 100);

    // Compute camera Z so the sphere fills the viewport nicely
    let camZ = 11;
    function syncCamera(w: number, h: number) {
      if (!w || !h) return;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      const fovV = (35 * Math.PI) / 180;
      const fovH = 2 * Math.atan(Math.tan(fovV / 2) * camera.aspect);
      camZ = (SPHERE_RADIUS * SPHERE_FRAME) / Math.tan(Math.min(fovV, fovH) / 2);
      camera.near = Math.max(0.1, camZ - SPHERE_RADIUS * 3);
      camera.far  = camZ + SPHERE_RADIUS * 3;
      camera.updateProjectionMatrix();
      uniforms.uNear.value = camera.near;
      uniforms.uFar.value  = camera.far;
    }

    // ── Geometry ──────────────────────────────────────────────────────────
    const { pos, aTint, aSize, aLayer } = buildGeometry(PARTICLE_COUNT);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos,    3));
    geo.setAttribute('aLayer',   new THREE.BufferAttribute(aLayer, 1));
    geo.setAttribute('aTint',    new THREE.BufferAttribute(aTint,  1));
    geo.setAttribute('aSize',    new THREE.BufferAttribute(aSize,  1));

    // ── Uniforms ──────────────────────────────────────────────────────────
    // The palette is read out of the accent ramp, not written here, so the whole
    // particle field follows --product-accent and the theme it resolves under.
    let ramp = buildRampColors();
    const initial = resolveOrbState(stateRef.current, theme);
    const uniforms = {
      uTime:         { value: 0 },
      uRotPhase:     { value: 0 },
      uLoopDuration: { value: LOOP_DURATION },
      uNoiseAmp:     { value: initial.noiseAmp },
      uSize:         { value: POINT_SIZE },
      uPixelRatio:   { value: pr },
      uRotSpeed:     { value: initial.rotSpeed },
      uBreathAmp:    { value: initial.breathAmp },
      uBreathSpeed:  { value: initial.breathSpeed },
      uAmpPulse:     { value: initial.ampPulse },
      uConverge:     { value: initial.converge },
      uRipple:       { value: initial.ripple },
      uAudio:        { value: 0 },
      uBass:         { value: 0 },
      uMid:          { value: 0 },
      uTreble:       { value: 0 },
      uColorBase:    { value: ramp[initial.colorBase].clone() },
      uColorAccent:  { value: ramp[initial.colorAccent].clone() },
      uOpacity:      { value: 0 },  // fades in from 0
      uNear:         { value: 0.1 },
      uFar:          { value: 100 },
    };

    // Additive glow works on dark; black particles on light need normal blending
    // or they disappear (additive black contributes nothing).
    const mat = new THREE.ShaderMaterial({
      uniforms,
      vertexShader:   VERT,
      fragmentShader: FRAG,
      transparent:    true,
      depthTest:      false,
      depthWrite:     false,
      blending:       lightTheme ? THREE.NormalBlending : THREE.AdditiveBlending,
    });

    scene.add(new THREE.Points(geo, mat));

    // ── Resize observer ───────────────────────────────────────────────────
    const ro = new ResizeObserver(entries => {
      const { width, height } = entries[0].contentRect;
      syncCamera(width, height);
    });
    ro.observe(container);
    syncCamera(container.clientWidth || size, container.clientHeight || size);

    // ── Pointer parallax ──────────────────────────────────────────────────
    let tgtPX = 0, tgtPY = 0, curPX = 0, curPY = 0;
    const onMouse = (e: MouseEvent) => {
      tgtPX = (e.clientX / window.innerWidth  - 0.5) * 2;
      tgtPY = (e.clientY / window.innerHeight - 0.5) * 2;
    };
    if (!reduceMotion) window.addEventListener('mousemove', onMouse);

    // ── Animated scalar bank ──────────────────────────────────────────────
    const current: Record<OrbNumericKey, number> = {
      noiseAmp:      initial.noiseAmp,
      rotSpeed:      initial.rotSpeed,
      breathAmp:     initial.breathAmp,
      breathSpeed:   initial.breathSpeed,
      ampPulse:      initial.ampPulse,
      converge:      initial.converge,
      ripple:        initial.ripple,
      audioReactive: initial.audioReactive,
      opacity:       initial.opacity,
      ring:          initial.ring,
    };

    // Snap to the resolved ramp immediately, so the first frame is already the
    // right colour rather than lerping in from whatever the last state left.
    const colBase   = ramp[initial.colorBase].clone();
    const colAccent = ramp[initial.colorAccent].clone();
    const tgtBase   = ramp[initial.colorBase].clone();
    const tgtAccent = ramp[initial.colorAccent].clone();

    let smoothedAudio = 0;
    let sBass = 0, sMid = 0, sTreble = 0;
    let ringPainted = -1;
    let activeTheme = theme;

    // Heavy smoothing so reactions read as fluid surface energy, not twitch:
    // gentle attack, slow release.
    const band = (cur: number, raw: number) =>
      cur + (raw - cur) * (raw > cur ? 0.28 : 0.08);

    // Soft-knee compression: keeps normal speech clearly visible while loud
    // input saturates, so a shout only pushes a bit past a normal voice.
    const compress = (x: number) => x / (1 + x * 0.8);

    // ── Render loop ───────────────────────────────────────────────────────
    const FADE_DURATION = 1000;
    const mountTime = performance.now();
    let prevNow = mountTime;

    const tick = () => {
      rafRef.current = requestAnimationFrame(tick);
      const now = performance.now();
      const dt  = Math.min((now - prevNow) / 1000, 0.05);
      prevNow   = now;

      const nextTheme = htmlTheme();
      if (nextTheme !== activeTheme) {
        activeTheme = nextTheme;
        mat.blending = nextTheme === 'light' ? THREE.NormalBlending : THREE.AdditiveBlending;
        mat.needsUpdate = true;
        ramp = buildRampColors();
      }

      const target = resolveOrbState(stateRef.current, activeTheme);
      const rate = Math.min((target.enterRate ?? DEFAULT_ENTER_RATE) * (dt * 60), 1);

      for (const key of ORB_NUMERIC_KEYS) {
        current[key] += (target[key] - current[key]) * rate;
      }

      tgtBase.copy(ramp[target.colorBase]);
      tgtAccent.copy(ramp[target.colorAccent]);
      colBase.lerp(tgtBase, rate);
      colAccent.lerp(tgtAccent, rate);

// Live audio: prefer the per-frame spectral ref, fall back to the scalar
      // prop. Smooth level + each band, then gate everything by the state's
      // reactivity (thinking/idle/etc. read as 0 → purely autonomous motion).
      const frame = audioDataRef.current?.current;
      const rawAudio = Math.min(Math.max(frame ? frame.level : audioRef.current, 0), 1);
      smoothedAudio += (rawAudio - smoothedAudio) * (rawAudio > smoothedAudio ? 0.28 : 0.08);
      sBass   = band(sBass,   frame ? frame.bass   : 0);
      sMid    = band(sMid,    frame ? frame.mid    : 0);
      sTreble = band(sTreble, frame ? frame.treble : 0);

      // Compress after smoothing, then gate by the state's reactivity.
      const react = current.audioReactive;
      uniforms.uNoiseAmp.value    = current.noiseAmp;
      uniforms.uBreathAmp.value   = current.breathAmp;
      uniforms.uBreathSpeed.value = current.breathSpeed;
      uniforms.uAmpPulse.value    = current.ampPulse;
      uniforms.uConverge.value    = current.converge;
      uniforms.uRipple.value      = current.ripple;
uniforms.uAudio.value       = compress(smoothedAudio) * react;
      uniforms.uBass.value        = compress(sBass) * react;
      uniforms.uMid.value         = compress(sMid) * react;
      uniforms.uTreble.value      = compress(sTreble) * react;
      uniforms.uColorBase.value.copy(colBase);
      uniforms.uColorAccent.value.copy(colAccent);

      uniforms.uRotSpeed.value = current.rotSpeed;
      uniforms.uRotPhase.value += current.rotSpeed * dt * 60 * (reduceMotion ? 0.25 : 1);

      const fadeIn = Math.min((now - mountTime) / FADE_DURATION, 1);
      uniforms.uOpacity.value = fadeIn * current.opacity;

      uniforms.uTime.value += reduceMotion ? dt * 0.35 : dt;

// Outer energy ring — a DOM layer, repainted only when it visibly moves.
      const ringIntensity = current.ring * (1 + compress(smoothedAudio) * current.audioReactive * 0.4);
      if (ringRef.current && Math.abs(ringIntensity - ringPainted) > 0.004) {
        ringPainted = ringIntensity;
        ringRef.current.style.opacity = String(Math.min(ringIntensity, 1));
        ringRef.current.style.transform = `scale(${1 + ringIntensity * 0.06})`;
      }

      curPX += (tgtPX - curPX) * 0.05;
      curPY += (tgtPY - curPY) * 0.05;
      camera.position.set(-curPX * 0.22, curPY * 0.22, camZ);
      camera.lookAt(0, 0, 0);

      renderer.render(scene, camera);
    };
    tick();

    return () => {
      cancelAnimationFrame(rafRef.current);
      window.removeEventListener('mousemove', onMouse);
      ro.disconnect();
      // Before forceContextLoss, which fires the same event on purpose.
      canvas.removeEventListener('webglcontextlost', onContextLost);
      renderer.dispose();
      // dispose() frees buffers but not the context. Every Ready → call swap
      // mounts a new orb, so contexts piled up until Chrome began dropping
      // them (often the live one). Release it now.
      renderer.forceContextLoss();
      geo.dispose();
      mat.dispose();
      if (container.contains(canvas)) container.removeChild(canvas);
    };
  }, [size, themeTick]);

  return (
    <div
      className={`relative ${className}`}
      style={{
        // Fluid up to `size`, with a floor so the sphere never collapses into an
        // unreadable dot on very narrow columns. The ResizeObserver keeps the
        // WebGL viewport in sync with the real box.
        width: `clamp(150px, 100%, ${size}px)`,
        aspectRatio: '1 / 1',
        // The grain layer blends, and without a stacking context of its own it
        // would read the page as its backdrop instead of the orb's layers.
        isolation: 'isolate',
      }}
    >
      {/* Stage wash. Belongs to the orb, not the page: the canvas stays flat and
          this travels with the visual wherever it is mounted. */}
      <div
        aria-hidden
        className="pointer-events-none absolute"
        style={{
          inset: '-16%',
          borderRadius: 'var(--radius-pill)',
          background:
            'radial-gradient(circle, var(--accent-wash) 0%, var(--accent-wash-soft) 44%, transparent 68%)',
        }}
      />

      {/* Halo — opacity/transform driven by the render loop, so it breathes with
          live audio rather than on a timer. */}
      <div
        ref={ringRef}
        aria-hidden
        className="pointer-events-none absolute"
        style={{
          inset: '-6%',
          borderRadius: 'var(--radius-pill)',
          opacity: 0,
          background:
            'radial-gradient(circle, transparent 58%, var(--accent-veil) 74%, var(--accent-veil-soft) 81%, transparent 87%)',
          willChange: 'opacity, transform',
        }}
      />

      {/* The bloom and the shadowed lower hemisphere. The orb and the composer
          are the only two things in this language that cast anything. */}
      <div
        aria-hidden
        className="pointer-events-none absolute"
        style={{
          inset: SHELL_INSET,
          borderRadius: 'var(--radius-pill)',
          boxShadow: 'var(--shadow-orb)',
        }}
      />

      <div
        ref={sweepRef}
        aria-hidden
        className="pointer-events-none absolute"
        style={{
          inset: SHELL_INSET,
          borderRadius: 'var(--radius-pill)',
          backgroundImage: SWEEP_GRADIENT,
          maskImage: SWEEP_MASK,
          WebkitMaskImage: SWEEP_MASK,
          animation: SWEEP_ANIMATION,
        }}
      />

      {/* Off-centre highlight. A light source up and to the left is the whole
          reason a flat disc reads as a sphere. */}
      <div
        aria-hidden
        className="pointer-events-none absolute"
        style={{
          inset: SHELL_INSET,
          borderRadius: 'var(--radius-pill)',
          background:
            'radial-gradient(circle at 36% 28%, var(--accent-tint-1) 0%, transparent 44%)',
          opacity: 0.2,
        }}
      />

      <div ref={containerRef} className="relative" style={{ width: '100%', height: '100%' }}>
        {/* No-WebGL / lost-context fallback. */}
        {fallback && <FallbackOrb state={state} audioRef={audioRef} audioDataRef={audioDataRef} />}
      </div>

      {/* Hairline inner ring, drawn over the field so it reads as the shell's own
          edge rather than a plate behind it. */}
      <div
        aria-hidden
        className="pointer-events-none absolute"
        style={{
          inset: shellInset(3),
          borderRadius: 'var(--radius-pill)',
          border: '1px solid var(--orb-ring)',
        }}
      />

      <div
        aria-hidden
        className="pointer-events-none absolute"
        style={{
          inset: SHELL_INSET,
          borderRadius: 'var(--radius-pill)',
          opacity: 0.09,
          mixBlendMode: 'overlay',
          backgroundImage: NOISE_TEXTURE,
          backgroundRepeat: 'repeat',
        }}
      />
    </div>
  );
});

ParticleOrb.displayName = 'ParticleOrb';
