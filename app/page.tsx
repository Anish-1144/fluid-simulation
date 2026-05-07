'use client';

import { useState, useRef, useCallback, useEffect } from 'react';
import dynamic from 'next/dynamic';

const FluidSim = dynamic(() => import('./components/FluidSim'), { ssr: false });

export default function Home() {
  // ── Image state ────────────────────────────────────────────────────────────
  const [bgSrc, setBgSrc]       = useState<string | undefined>('/image.png');
  const fileInputRef             = useRef<HTMLInputElement>(null);
  const prevUrlRef               = useRef<string | null>(null);

  // ── Benchmark-controlled parameters ───────────────────────────────────────
  // waveSpeed capped at 0.95 inside FluidSim (CFL stability), but kept below here too
  const [radius,     setRadius]     = useState(35);   // ripple radius px
  const [speed,      setSpeed]      = useState(0.9);  // wave propagation speed
  const [hover,      setHover]      = useState(3.5);  // hover strength
  const [damp,       setDamp]       = useState(0.001);// wave damping

  // ── FPS tracking ──────────────────────────────────────────────────────────
  const [fps, setFps]           = useState(0);
  const fpsRef                  = useRef({ count: 0, last: performance.now() });

  useEffect(() => {
    let id: number;
    const tick = () => {
      id = requestAnimationFrame(tick);
      fpsRef.current.count++;
      const now = performance.now();
      if (now - fpsRef.current.last >= 1000) {
        setFps(fpsRef.current.count);
        fpsRef.current.count = 0;
        fpsRef.current.last  = now;
      }
    };
    id = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(id);
  }, []);

  // ── Keyboard controls (for benchmark / Codex evaluation) ──────────────────
  // [  ]  →  ripple radius  ±5  (range 10–80)
  // -  =  →  wave speed     ±0.05 (range 0.3–0.95)
  // ;  '  →  hover strength ±0.5  (range 0–6)
  // ,  .  →  damping        ±0.0005 (range 0–0.02)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // ignore if user is typing in an input
      if ((e.target as HTMLElement).tagName === 'INPUT') return;
      switch (e.key) {
        case ']': setRadius(r => Math.min(80,   r + 5));          break;
        case '[': setRadius(r => Math.max(10,   r - 5));          break;
        case '=': setSpeed(s  => +Math.min(0.95, s + 0.05).toFixed(2)); break;
        case '-': setSpeed(s  => +Math.max(0.30, s - 0.05).toFixed(2)); break;
        case "'": setHover(h  => +Math.min(6,   h + 0.5).toFixed(1));   break;
        case ';': setHover(h  => +Math.max(0,   h - 0.5).toFixed(1));   break;
        case '.': setDamp(d   => +Math.min(0.02, d + 0.0005).toFixed(4)); break;
        case ',': setDamp(d   => +Math.max(0,    d - 0.0005).toFixed(4)); break;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // ── window.__fluidBench — programmatic API for automated benchmarks ────────
  useEffect(() => {
    (window as unknown as Record<string, unknown>)['__fluidBench'] = {
      setRippleRadius:  (v: number) => setRadius(r => Math.min(80,   Math.max(10,   v))),
      setWaveSpeed:     (v: number) => setSpeed (Math.min(0.95, Math.max(0.30, v))),
      setHoverStrength: (v: number) => setHover (Math.min(6,    Math.max(0,    v))),
      setDamping:       (v: number) => setDamp  (Math.min(0.02, Math.max(0,    v))),
      getParams: () => ({ rippleRadius: radius, waveSpeed: speed, hoverStrength: hover, damping: damp, fps }),
    };
  }, [radius, speed, hover, damp, fps]);

  // ── Image helpers ──────────────────────────────────────────────────────────
  const applyFile = useCallback((file: File) => {
    if (!file.type.startsWith('image/')) return;
    if (prevUrlRef.current) URL.revokeObjectURL(prevUrlRef.current);
    const url = URL.createObjectURL(file);
    prevUrlRef.current = url;
    setBgSrc(url);
  }, []);

  const onFileChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) applyFile(file);
    e.target.value = '';
  }, [applyFile]);

  const onDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    const file = e.dataTransfer.files?.[0];
    if (file) applyFile(file);
  }, [applyFile]);

  const onDragOver = useCallback((e: React.DragEvent) => { e.preventDefault(); }, []);

  // ── Render ─────────────────────────────────────────────────────────────────
  return (
    <main
      style={{ width: '100vw', height: '100vh', overflow: 'hidden', background: '#000', position: 'relative' }}
      onDrop={onDrop}
      onDragOver={onDragOver}
    >
      {/* Fluid simulation */}
      <FluidSim
        imageSrc={bgSrc}
        hoverStrength={hover}
        clickStrength={6}
        rippleRadius={radius}
        damping={damp}
        waveSpeed={speed}
      />

      {/* ── Benchmark HUD — top-left ── */}
      <div style={{
        position: 'absolute', top: '16px', left: '16px', zIndex: 30,
        fontFamily: 'monospace', fontSize: '11px', lineHeight: '1.7',
        color: 'rgba(255,255,255,0.75)',
        background: 'rgba(0,0,0,0.45)',
        backdropFilter: 'blur(8px)',
        border: '1px solid rgba(255,255,255,0.1)',
        borderRadius: '8px',
        padding: '10px 14px',
        pointerEvents: 'none',
        userSelect: 'none',
      }}>
        <div style={{ color: 'rgba(255,255,255,0.4)', marginBottom: '4px', letterSpacing: '0.08em' }}>FLUID SIM PARAMS</div>
        <Row label="Ripple radius" value={`${radius}px`}  keys="[ ]" />
        <Row label="Wave speed"   value={speed.toFixed(2)} keys="- =" />
        <Row label="Hover str."   value={hover.toFixed(1)} keys="; '" />
        <Row label="Damping"      value={damp.toFixed(4)}  keys=", ." />
        <div style={{ borderTop: '1px solid rgba(255,255,255,0.1)', marginTop: '6px', paddingTop: '6px', color: fps < 30 ? '#f87171' : '#4ade80' }}>
          FPS: {fps}
        </div>
      </div>

      {/* ── Image picker — bottom-right ── */}
      <input ref={fileInputRef} type="file" accept="image/*" style={{ display: 'none' }} onChange={onFileChange} />

      <div style={{ position: 'absolute', bottom: '20px', right: '20px', zIndex: 30, display: 'flex', gap: '8px' }}>
        {bgSrc && prevUrlRef.current && (
          <button
            onClick={() => { URL.revokeObjectURL(prevUrlRef.current!); prevUrlRef.current = null; setBgSrc(undefined); }}
            style={btnStyle}
          >
            <svg width="11" height="11" viewBox="0 0 11 11" fill="none">
              <path d="M1 1l9 9M10 1L1 10" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round"/>
            </svg>
            Reset
          </button>
        )}
        <button onClick={() => fileInputRef.current?.click()} style={btnStyle}>
          <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
            <rect x="1" y="1" width="12" height="12" rx="2" stroke="currentColor" strokeWidth="1.3"/>
            <circle cx="4" cy="4" r="1.1" fill="currentColor"/>
            <path d="M1 9.5l2.5-2.5 2 2 2-2 4.5 4" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round" strokeLinejoin="round"/>
          </svg>
          {bgSrc ? 'Change image' : 'Add image'}
        </button>
      </div>
    </main>
  );
}

// ── Helpers ──────────────────────────────────────────────────────────────────

function Row({ label, value, keys }: { label: string; value: string; keys: string }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', gap: '24px' }}>
      <span style={{ color: 'rgba(255,255,255,0.5)' }}>{label}</span>
      <span>
        <span style={{ color: '#93c5fd', marginRight: '8px' }}>{value}</span>
        <span style={{ color: 'rgba(255,255,255,0.3)' }}>{keys}</span>
      </span>
    </div>
  );
}

const btnStyle: React.CSSProperties = {
  display: 'flex', alignItems: 'center', gap: '6px',
  padding: '8px 14px',
  background: 'rgba(255,255,255,0.08)',
  border: '1px solid rgba(255,255,255,0.15)',
  borderRadius: '8px',
  color: 'rgba(255,255,255,0.82)',
  fontSize: '12px',
  backdropFilter: 'blur(10px)',
  cursor: 'pointer',
  fontFamily: 'monospace',
};
