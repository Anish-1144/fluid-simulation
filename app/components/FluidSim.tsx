'use client';

import { useEffect, useRef, useCallback } from 'react';

// ─── Shaders ────────────────────────────────────────────────────────────────

const SIM_VERT = `
attribute vec2 a_position;
void main() {
  gl_Position = vec4(a_position, 0.0, 1.0);
}
`;

// Configurable uniforms replace hard-coded values so props drive behaviour
const SIM_FRAG = `
precision highp float;
uniform sampler2D u_state;
uniform vec2  u_resolution;
uniform vec2  u_mouse;
uniform float u_disturbance;   /* combined hover+click amount (0 = none) */
uniform vec2  u_autoPos;
uniform float u_autoStrength;
uniform float u_rippleRadius;
uniform float u_damping;
uniform float u_waveSpeed;
uniform float u_delta;
uniform bool  u_isFirst;

void main() {
  vec2 fc = gl_FragCoord.xy;
  if (u_isFirst) { gl_FragColor = vec4(0.0); return; }

  vec4 cur   = texture2D(u_state, fc / u_resolution);
  float p    = cur.x;
  float pVel = cur.y;

  float pr = texture2D(u_state, (fc + vec2( 1.0,  0.0)) / u_resolution).x;
  float pl = texture2D(u_state, (fc + vec2(-1.0,  0.0)) / u_resolution).x;
  float pu = texture2D(u_state, (fc + vec2( 0.0,  1.0)) / u_resolution).x;
  float pd = texture2D(u_state, (fc + vec2( 0.0, -1.0)) / u_resolution).x;

  if (fc.x < 1.0)                   pl = pr;
  if (fc.x > u_resolution.x - 1.0)  pr = pl;
  if (fc.y < 1.0)                   pd = pu;
  if (fc.y > u_resolution.y - 1.0)  pu = pd;

  float s = u_waveSpeed;
  pVel += u_delta * s * (-2.0 * p + pr + pl) / 4.0;
  pVel += u_delta * s * (-2.0 * p + pu + pd) / 4.0;
  p    += u_delta * pVel;
  pVel -= 0.005 * u_delta * p;
  pVel *= 1.0 - u_damping * u_delta;
  p    *= 0.9995;

  /* Mouse disturbance — fires on hover (velocity > 0) or click */
  if (u_disturbance > 0.001) {
    float d = distance(fc, u_mouse);
    if (d <= u_rippleRadius)
      p += u_disturbance * (1.0 - d / u_rippleRadius);
  }

  /* Auto-ripple point */
  if (u_autoStrength > 0.001) {
    float d = distance(fc, u_autoPos);
    float ar = u_rippleRadius * 1.6;
    if (d <= ar)
      p += u_autoStrength * (1.0 - d / ar);
  }

  float gx = (pr - pl) / 2.0;
  float gy = (pu - pd) / 2.0;
  gl_FragColor = vec4(p, pVel, gx, gy);
}
`;

const DISPLAY_VERT = `
attribute vec2 a_position;
varying vec2 v_uv;
void main() {
  v_uv = a_position * 0.5 + 0.5;
  gl_Position = vec4(a_position, 0.0, 1.0);
}
`;

const DISPLAY_FRAG = `
precision highp float;
varying vec2 v_uv;
uniform sampler2D u_state;
uniform sampler2D u_texture;

void main() {
  vec4 data  = texture2D(u_state, v_uv);
  vec2 off   = 0.06 * data.zw;
  vec4 color = texture2D(u_texture, v_uv + off);

  vec3 normal   = normalize(vec3(-data.z, 0.3, -data.w));
  vec3 lightDir = normalize(vec3(-2.0, 8.0, 4.0));
  float glint   = pow(max(0.0, dot(normal, lightDir)), 80.0);
  color.rgb    += glint * 0.55;

  /* Clamp to [0,1] — prevents oversaturation on bright images with strong glint */
  gl_FragColor = vec4(clamp(color.rgb, 0.0, 1.0), color.a);
}
`;

// ─── WebGL helpers ───────────────────────────────────────────────────────────

function compileShader(gl: WebGLRenderingContext, src: string, type: number): WebGLShader {
  const s = gl.createShader(type)!;
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS))
    throw new Error(gl.getShaderInfoLog(s) || 'Shader error');
  return s;
}

function createProgram(gl: WebGLRenderingContext, vert: string, frag: string): WebGLProgram {
  const p = gl.createProgram()!;
  gl.attachShader(p, compileShader(gl, vert, gl.VERTEX_SHADER));
  gl.attachShader(p, compileShader(gl, frag, gl.FRAGMENT_SHADER));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS))
    throw new Error(gl.getProgramInfoLog(p) || 'Link error');
  return p;
}

function createSimTex(gl: WebGLRenderingContext, w: number, h: number): WebGLTexture {
  const t = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.FLOAT, null);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return t;
}

// Scale large images down so they stay within WebGL's max texture size (2048 is safe on all devices)
function scaleToFit(img: HTMLImageElement, maxPx = 2048): TexImageSource {
  if (img.naturalWidth <= maxPx && img.naturalHeight <= maxPx) return img;
  const c = document.createElement('canvas');
  const ratio = maxPx / Math.max(img.naturalWidth, img.naturalHeight);
  c.width  = Math.round(img.naturalWidth  * ratio);
  c.height = Math.round(img.naturalHeight * ratio);
  c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
  return c;
}

function texFromImage(gl: WebGLRenderingContext, img: HTMLImageElement): WebGLTexture {
  const src = scaleToFit(img);
  const t = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  // CLAMP_TO_EDGE required for non-power-of-two images in WebGL 1
  // (REPEAT on NPOT textures renders as solid black)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return t;
}

// Colorful blob background used when no imageSrc is provided
function generateBlobTexture(gl: WebGLRenderingContext): WebGLTexture {
  const SIZE = 512;
  const data = new Uint8Array(SIZE * SIZE * 4);

  const blobs: [number, number, number, number, number, number][] = [
    // cx,   cy,   r,    R,   G,   B
    [0.14, 0.78, 0.44, 255, 100,  20],  // orange
    [0.82, 0.28, 0.40,  20, 140, 255],  // blue
    [0.50, 0.52, 0.30,  90,  30, 200],  // purple
    [0.78, 0.74, 0.38,   0, 200, 150],  // teal
    [0.22, 0.22, 0.34, 210,  50, 255],  // violet
    [0.60, 0.10, 0.28, 255, 190,  20],  // yellow
    [0.38, 0.86, 0.30, 255,  50,  80],  // red
  ];

  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const i = (y * SIZE + x) * 4;
      const nx = x / SIZE, ny = y / SIZE;
      let r = 4, g = 4, b = 16;
      for (const [cx, cy, rad, R, G, B] of blobs) {
        const s = Math.max(0, 1 - Math.hypot(nx - cx, ny - cy) / rad) ** 2 * 0.9;
        r += R * s; g += G * s; b += B * s;
      }
      data[i]     = Math.min(255, r);
      data[i + 1] = Math.min(255, g);
      data[i + 2] = Math.min(255, b);
      data[i + 3] = 255;
    }
  }

  const t = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, SIZE, SIZE, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
  return t;
}

// ─── Public props interface ───────────────────────────────────────────────────

export interface FluidSimProps {
  /** Background image URL. Falls back to built-in colorful blob texture. */
  imageSrc?: string;
  /** Ripple strength when hovering / moving mouse (0–3). Default 1. */
  hoverStrength?: number;
  /** Extra ripple strength on click / drag (0–4). Default 2.5. */
  clickStrength?: number;
  /** Ripple radius in CSS pixels. Default 22. */
  rippleRadius?: number;
  /** Wave damping per frame (0–0.02). Higher = faster decay. Default 0.002. */
  damping?: number;
  /** Wave propagation speed multiplier (0.5–2). Default 1. */
  waveSpeed?: number;
  /** Emit ambient ripples at random positions. Default false. */
  autoRipple?: boolean;
  /** Milliseconds between auto-ripples. Default 1600. */
  autoRippleInterval?: number;
  className?: string;
  style?: React.CSSProperties;
}

// ─── Component ───────────────────────────────────────────────────────────────

export default function FluidSim({
  imageSrc,
  hoverStrength = 1,
  clickStrength = 2.5,
  rippleRadius = 22,
  damping = 0.002,
  waveSpeed = 1,
  autoRipple = false,
  autoRippleInterval = 1600,
  className,
  style,
}: FluidSimProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  // All mutable state lives here so the render loop always reads current values
  const stateRef = useRef({
    mouse: { x: 0, y: 0, over: false, down: false, velocity: 0 },
    auto:  { x: 0, y: 0, strength: 0 },
    animId: 0,
    isFirst: true,
  });

  // Props that the render loop reads per-frame — stored in a ref so changing
  // them doesn't trigger a full WebGL reinit (only imageSrc does that).
  const propsRef = useRef({ hoverStrength, clickStrength, rippleRadius, damping, waveSpeed });
  propsRef.current = { hoverStrength, clickStrength, rippleRadius, damping, waveSpeed };

  // ── Mouse/touch handlers ──────────────────────────────────────────────────

  const onMouseMove = useCallback((e: MouseEvent) => {
    const c = canvasRef.current;
    if (!c) return;
    const r = c.getBoundingClientRect();
    const nx = e.clientX - r.left;
    const ny = r.height - (e.clientY - r.top);
    const m = stateRef.current.mouse;
    m.velocity = Math.min(Math.hypot(nx - m.x, ny - m.y), 40); // cap at 40 px/event
    m.x = nx; m.y = ny; m.over = true;
  }, []);

  const onMouseLeave = useCallback(() => {
    const m = stateRef.current.mouse;
    m.over = false; m.down = false; m.velocity = 0;
  }, []);

  const onTouch = useCallback((e: TouchEvent) => {
    e.preventDefault();
    const c = canvasRef.current;
    if (!c) return;
    const r = c.getBoundingClientRect();
    const t = e.touches[0];
    const nx = t.clientX - r.left;
    const ny = r.height - (t.clientY - r.top);
    const m = stateRef.current.mouse;
    m.velocity = Math.min(Math.hypot(nx - m.x, ny - m.y), 40);
    m.x = nx; m.y = ny; m.over = true; m.down = true;
  }, []);

  // ── WebGL init (re-runs only when imageSrc changes) ───────────────────────

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    let cancelled = false;
    let cleanupFn = () => {};

    function run(imageEl?: HTMLImageElement) {
      if (cancelled) return;

      const gl = canvas!.getContext('webgl', { antialias: false }) as WebGLRenderingContext;
      if (!gl) return;

      if (!gl.getExtension('OES_texture_float')) {
        console.error('FluidSim: OES_texture_float not supported');
        return;
      }
      gl.getExtension('OES_texture_float_linear');

      const resize = () => {
        canvas!.width  = canvas!.clientWidth;
        canvas!.height = canvas!.clientHeight;
      };
      resize();
      window.addEventListener('resize', resize);

      const simProg  = createProgram(gl, SIM_VERT, SIM_FRAG);
      const dispProg = createProgram(gl, DISPLAY_VERT, DISPLAY_FRAG);

      const quad = gl.createBuffer()!;
      gl.bindBuffer(gl.ARRAY_BUFFER, quad);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1,-1, 1,-1, -1,1, 1,1]), gl.STATIC_DRAW);

      let texA = createSimTex(gl, canvas!.width, canvas!.height);
      let texB = createSimTex(gl, canvas!.width, canvas!.height);
      let fboA = gl.createFramebuffer()!;
      let fboB = gl.createFramebuffer()!;
      const attachFbo = (fbo: WebGLFramebuffer, tex: WebGLTexture) => {
        gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      };
      attachFbo(fboA, texA);
      attachFbo(fboB, texB);

      // Verify float framebuffer is supported on this device
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
        console.error('FluidSim: float framebuffer not supported on this device');
        return;
      }

      const bgTex = imageEl ? texFromImage(gl, imageEl) : generateBlobTexture(gl);
      let prevW = canvas!.width, prevH = canvas!.height;
      stateRef.current.isFirst = true;

      // Cache uniform locations to avoid per-frame lookups
      const uSim = {
        state:        gl.getUniformLocation(simProg, 'u_state'),
        resolution:   gl.getUniformLocation(simProg, 'u_resolution'),
        mouse:        gl.getUniformLocation(simProg, 'u_mouse'),
        disturbance:  gl.getUniformLocation(simProg, 'u_disturbance'),
        autoPos:      gl.getUniformLocation(simProg, 'u_autoPos'),
        autoStrength: gl.getUniformLocation(simProg, 'u_autoStrength'),
        rippleRadius: gl.getUniformLocation(simProg, 'u_rippleRadius'),
        damping:      gl.getUniformLocation(simProg, 'u_damping'),
        waveSpeed:    gl.getUniformLocation(simProg, 'u_waveSpeed'),
        delta:        gl.getUniformLocation(simProg, 'u_delta'),
        isFirst:      gl.getUniformLocation(simProg, 'u_isFirst'),
      };
      const uDisp = {
        state:   gl.getUniformLocation(dispProg, 'u_state'),
        texture: gl.getUniformLocation(dispProg, 'u_texture'),
      };
      const simPos  = gl.getAttribLocation(simProg,  'a_position');
      const dispPos = gl.getAttribLocation(dispProg, 'a_position');

      function loop() {
        stateRef.current.animId = requestAnimationFrame(loop);
        const w = canvas!.width, h = canvas!.height;
        const { mouse, auto, isFirst } = stateRef.current;
        const { hoverStrength, clickStrength, rippleRadius, damping, waveSpeed } = propsRef.current;
        // CFL stability condition: s <= 1.0 — clamp to prevent numerical blow-up
        const safeSpeed = Math.min(waveSpeed, 0.95);

        // Rebuild sim textures on resize
        if (w !== prevW || h !== prevH) {
          gl.deleteTexture(texA); gl.deleteTexture(texB);
          gl.deleteFramebuffer(fboA); gl.deleteFramebuffer(fboB);
          texA = createSimTex(gl, w, h); texB = createSimTex(gl, w, h);
          fboA = gl.createFramebuffer()!; fboB = gl.createFramebuffer()!;
          attachFbo(fboA, texA); attachFbo(fboB, texB);
          stateRef.current.isFirst = true;
          prevW = w; prevH = h;
        }

        // Hover ripples scale with mouse velocity; click adds a constant boost
        const hoverAmt = mouse.over
          ? Math.min(mouse.velocity * 0.09, 1.0) * hoverStrength
          : 0;
        const disturbance = hoverAmt + (mouse.down ? clickStrength : 0);

        // Decay velocity so a fast swipe doesn't ripple forever
        mouse.velocity *= 0.78;

        // Decay auto-ripple strength
        auto.strength *= 0.88;

        // ── Simulation pass ──────────────────────────────────────────────
        gl.bindFramebuffer(gl.FRAMEBUFFER, fboB);
        gl.viewport(0, 0, w, h);
        gl.useProgram(simProg);
        gl.bindBuffer(gl.ARRAY_BUFFER, quad);
        gl.enableVertexAttribArray(simPos);
        gl.vertexAttribPointer(simPos, 2, gl.FLOAT, false, 0, 0);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, texA);
        gl.uniform1i(uSim.state, 0);
        gl.uniform2f(uSim.resolution, w, h);
        gl.uniform2f(uSim.mouse, mouse.x, mouse.y);
        gl.uniform1f(uSim.disturbance, disturbance);
        gl.uniform2f(uSim.autoPos, auto.x, auto.y);
        gl.uniform1f(uSim.autoStrength, auto.strength);
        gl.uniform1f(uSim.rippleRadius, rippleRadius);
        gl.uniform1f(uSim.damping, damping);
        gl.uniform1f(uSim.waveSpeed, safeSpeed);
        gl.uniform1f(uSim.delta, 1.0);
        gl.uniform1i(uSim.isFirst, isFirst ? 1 : 0);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        stateRef.current.isFirst = false;

        [texA, texB] = [texB, texA];
        [fboA, fboB] = [fboB, fboA];

        // ── Display pass ─────────────────────────────────────────────────
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, w, h);
        gl.useProgram(dispProg);
        gl.bindBuffer(gl.ARRAY_BUFFER, quad);
        gl.enableVertexAttribArray(dispPos);
        gl.vertexAttribPointer(dispPos, 2, gl.FLOAT, false, 0, 0);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, texA);
        gl.uniform1i(uDisp.state, 0);
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, bgTex);
        gl.uniform1i(uDisp.texture, 1);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      }

      loop();

      // Event listeners
      const onDown  = () => { stateRef.current.mouse.down = true; };
      const onUp    = () => { stateRef.current.mouse.down = false; };
      const onTouchEnd = () => { stateRef.current.mouse.down = false; stateRef.current.mouse.over = false; };

      canvas!.addEventListener('mousemove',  onMouseMove);
      canvas!.addEventListener('mouseleave', onMouseLeave);
      canvas!.addEventListener('mousedown',  onDown);
      canvas!.addEventListener('mouseup',    onUp);
      canvas!.addEventListener('touchmove',  onTouch, { passive: false });
      canvas!.addEventListener('touchstart', onTouch, { passive: false });
      canvas!.addEventListener('touchend',   onTouchEnd);

      cleanupFn = () => {
        cancelAnimationFrame(stateRef.current.animId);
        window.removeEventListener('resize', resize);
        canvas!.removeEventListener('mousemove',  onMouseMove);
        canvas!.removeEventListener('mouseleave', onMouseLeave);
        canvas!.removeEventListener('mousedown',  onDown);
        canvas!.removeEventListener('mouseup',    onUp);
        canvas!.removeEventListener('touchmove',  onTouch);
        canvas!.removeEventListener('touchstart', onTouch);
        canvas!.removeEventListener('touchend',   onTouchEnd);
      };
    }

    if (imageSrc) {
      const img = new Image();
      img.onload = () => run(img);
      img.onerror = () => run();
      img.src = imageSrc;
    } else {
      run();
    }

    return () => { cancelled = true; cleanupFn(); };
  }, [imageSrc, onMouseMove, onMouseLeave, onTouch]);

  // ── Auto-ripple interval (separate effect, no WebGL reinit) ───────────────

  useEffect(() => {
    if (!autoRipple) return;
    const id = setInterval(() => {
      const c = canvasRef.current;
      if (!c) return;
      stateRef.current.auto = {
        x: Math.random() * c.width,
        y: Math.random() * c.height,
        strength: 0.7 + Math.random() * 0.6,
      };
    }, autoRippleInterval);
    return () => clearInterval(id);
  }, [autoRipple, autoRippleInterval]);

  return (
    <canvas
      ref={canvasRef}
      className={className}
      style={{ display: 'block', width: '100%', height: '100%', cursor: 'crosshair', ...style }}
    />
  );
}
