import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import './CyberBackground.css';

const CONSOLE_PREFIXES = [
  '/dashboard',
  '/scan-link',
  '/verify-image',
  '/verify-video',
  '/audio-verify',
  '/history',
  '/profile',
  '/admin',
];

function isConsoleRoute(pathname) {
  return CONSOLE_PREFIXES.some((prefix) => pathname.startsWith(prefix));
}

export default function CyberBackground() {
  const { pathname } = useLocation();
  const canvasRef = useRef(null);
  const scanActiveRef = useRef(false);
  const [scanActive, setScanActive] = useState(false);

  const [reducedMotion, setReducedMotion] = useState(() =>
    typeof window !== 'undefined'
      ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : true
  );
  const [smallScreen, setSmallScreen] = useState(() =>
    typeof window !== 'undefined'
      ? window.matchMedia('(max-width: 767px)').matches
      : true
  );

  useEffect(() => {
    const rmQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    const smQuery = window.matchMedia('(max-width: 767px)');

    const onRmChange = (e) => setReducedMotion(e.matches);
    const onSmChange = (e) => setSmallScreen(e.matches);
    const onScanState = (e) => {
      const next = Boolean(e?.detail?.active);
      scanActiveRef.current = next;
      setScanActive(next);
    };

    rmQuery.addEventListener('change', onRmChange);
    smQuery.addEventListener('change', onSmChange);
    window.addEventListener('shieldai:scan-state', onScanState);
    return () => {
      rmQuery.removeEventListener('change', onRmChange);
      smQuery.removeEventListener('change', onSmChange);
      window.removeEventListener('shieldai:scan-state', onScanState);
    };
  }, []);

  const enabled = !reducedMotion && !smallScreen;
  const subtleMode = isConsoleRoute(pathname);

  useEffect(() => {
    if (!enabled) return undefined;
    const canvas = canvasRef.current;
    if (!canvas) return undefined;

    const ctx = canvas.getContext('2d');
    if (!ctx) return undefined;

    let animationFrameId;
    let width = window.innerWidth;
    let height = window.innerHeight;
    let particles = [];
    let packets = [];
    let gridMarkers = [];
    let lastPacketSpawn = 0;
    let sweepY = -80;

    const GRID_SIZE = 56;
    const maxLinkDistance = 155;

    const mouse = {
      x: null,
      y: null,
      normX: 0,
      normY: 0,
      radius: 155,
    };
    const parallax = { x: 0, y: 0 };

    const handleMouseMove = (e) => {
      mouse.x = e.clientX;
      mouse.y = e.clientY;
      mouse.normX = e.clientX / Math.max(1, width) - 0.5;
      mouse.normY = e.clientY / Math.max(1, height) - 0.5;
    };

    const handleMouseLeave = () => {
      mouse.x = null;
      mouse.y = null;
      mouse.normX = 0;
      mouse.normY = 0;
    };

    window.addEventListener('mousemove', handleMouseMove, { passive: true });
    window.addEventListener('mouseleave', handleMouseLeave, { passive: true });

    const palette = [
      { r: 56, g: 189, b: 248 },  // Sky Cyan
      { r: 99, g: 102, b: 241 },  // Indigo
      { r: 168, g: 85, b: 247 },  // Purple
      { r: 16, g: 185, b: 129 },  // Emerald
    ];

    const initGridMarkers = () => {
      gridMarkers = [];
      const cols = Math.floor(width / GRID_SIZE);
      const rows = Math.floor(height / GRID_SIZE);
      for (let gx = 1; gx < cols; gx++) {
        for (let gy = 1; gy < rows; gy++) {
          // Sparse calibration intersections (~12% of grid corners)
          if (((gx * 7 + gy * 13) % 9) === 0) {
            gridMarkers.push({
              x: gx * GRID_SIZE,
              y: gy * GRID_SIZE,
              glow: 0,
            });
          }
        }
      }
    };

    const initParticles = () => {
      particles = [];
      packets = [];
      const count = Math.min(Math.max(Math.floor((width * height) / 22000), 40), 74);

      for (let i = 0; i < count; i++) {
        const color = palette[i % palette.length];
        const depth = 0.45 + Math.random() * 0.65;
        const baseAlpha = (Math.random() * 0.34 + 0.42) * Math.min(1, depth + 0.15);

        particles.push({
          x: Math.random() * width,
          y: Math.random() * height,
          vx: (Math.random() - 0.5) * 0.42 * depth,
          vy: (Math.random() - 0.5) * 0.42 * depth,
          depth,
          radius: (Math.random() * 1.8 + 1.2) * (0.7 + depth * 0.45),
          color,
          alpha: baseAlpha,
          baseAlpha,
          pulseSpeed: Math.random() * 0.02 + 0.008,
          pulseAngle: Math.random() * Math.PI * 2,
          _px: 0,
          _py: 0,
        });
      }
    };

    const handleResize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = width * dpr;
      canvas.height = height * dpr;
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      initParticles();
      initGridMarkers();
    };

    handleResize();
    window.addEventListener('resize', handleResize);

    let isTabVisible = !document.hidden;
    const handleVisibilityChange = () => {
      isTabVisible = !document.hidden;
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);

    const animate = (now) => {
      if (isTabVisible) {
        ctx.clearRect(0, 0, width, height);

        const isBurst = scanActiveRef.current;
        const routeAlphaScale = subtleMode ? 0.6 : 1;

        // Smooth camera parallax shift
        parallax.x += (mouse.normX * 26 - parallax.x) * 0.05;
        parallax.y += (mouse.normY * 18 - parallax.y) * 0.05;

        // Synchronized horizontal sweep position driving sparse grid intersection pings
        sweepY += isBurst ? 3.2 : 1.15;
        if (sweepY > height + 100) sweepY = -80;

        for (let g = 0; g < gridMarkers.length; g++) {
          const m = gridMarkers[g];
          const distToSweep = Math.abs(m.y - sweepY);
          if (distToSweep < 42) {
            m.glow = Math.max(m.glow, (1 - distToSweep / 42) * 0.75);
          } else {
            m.glow *= 0.94;
          }

          if (m.glow > 0.03) {
            const gAlpha = m.glow * 0.42 * routeAlphaScale;
            // Subtle highlighted grid cell + crosshair '+'
            ctx.fillStyle = `rgba(56, 189, 248, ${(gAlpha * 0.12).toFixed(3)})`;
            ctx.fillRect(m.x, m.y, GRID_SIZE, GRID_SIZE);

            ctx.strokeStyle = `rgba(56, 189, 248, ${gAlpha.toFixed(3)})`;
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(m.x - 4, m.y);
            ctx.lineTo(m.x + 4, m.y);
            ctx.moveTo(m.x, m.y - 4);
            ctx.lineTo(m.x, m.y + 4);
            ctx.stroke();
          }
        }

        // Update particles
        const speedBoost = isBurst ? 1.55 : 1;
        for (let i = 0; i < particles.length; i++) {
          const p = particles[i];
          p.x += p.vx * speedBoost;
          p.y += p.vy * speedBoost;

          if (p.x < 0 || p.x > width) p.vx *= -1;
          if (p.y < 0 || p.y > height) p.vy *= -1;

          p.pulseAngle += p.pulseSpeed;
          p.alpha = p.baseAlpha + Math.sin(p.pulseAngle) * 0.14;

          const px = p.x - parallax.x * p.depth;
          const py = p.y - parallax.y * p.depth;

          if (mouse.x !== null && mouse.y !== null) {
            const dx = mouse.x - px;
            const dy = mouse.y - py;
            const dist = Math.hypot(dx, dy);
            if (dist < mouse.radius && dist > 0) {
              const force = (mouse.radius - dist) / mouse.radius;
              p.x -= (dx / dist) * force * 1.45 * p.depth;
              p.y -= (dy / dist) * force * 1.45 * p.depth;
            }
          }

          p._px = px;
          p._py = py;
        }

        // Track candidate edges to spawn live data-packet pulses
        const candidateEdges = [];

        for (let i = 0; i < particles.length; i++) {
          const p = particles[i];
          const px = p._px;
          const py = p._py;

          let hoverBoost = 0;
          if (mouse.x !== null && mouse.y !== null) {
            const md = Math.hypot(px - mouse.x, py - mouse.y);
            if (md < mouse.radius) {
              hoverBoost = 1 - md / mouse.radius;
            }
          }

          for (let j = i + 1; j < particles.length; j++) {
            const p2 = particles[j];
            const dx = px - p2._px;
            const dy = py - p2._py;
            const dist = Math.hypot(dx, dy);

            if (dist < maxLinkDistance) {
              const distFade = 1 - dist / maxLinkDistance;
              const linkAlpha = distFade * (0.24 + (isBurst ? 0.1 : 0)) * routeAlphaScale;
              ctx.beginPath();
              ctx.moveTo(px, py);
              ctx.lineTo(p2._px, p2._py);
              ctx.strokeStyle = `rgba(${p.color.r}, ${p.color.g}, ${p.color.b}, ${linkAlpha.toFixed(3)})`;
              ctx.lineWidth = 0.85;
              ctx.stroke();

              if (candidateEdges.length < 40 && dist > 45) {
                candidateEdges.push([i, j]);
              }
            }
          }

          // Cursor energy focus: cyan-to-indigo gradient tether
          if (hoverBoost > 0) {
            const grad = ctx.createLinearGradient(px, py, mouse.x, mouse.y);
            const focusAlpha = hoverBoost * 0.52 * routeAlphaScale;
            grad.addColorStop(0, `rgba(56, 189, 248, ${focusAlpha.toFixed(3)})`);
            grad.addColorStop(1, `rgba(99, 102, 241, ${(focusAlpha * 0.65).toFixed(3)})`);
            ctx.beginPath();
            ctx.moveTo(px, py);
            ctx.lineTo(mouse.x, mouse.y);
            ctx.strokeStyle = grad;
            ctx.lineWidth = 1.15;
            ctx.stroke();
          }

          // Particle glow + cursor focus swell
          const nodeRadius = p.radius * (1 + hoverBoost * 0.65);
          const nodeAlpha = Math.min(0.95, Math.max(0.15, p.alpha + hoverBoost * 0.35)) * routeAlphaScale;

          ctx.beginPath();
          ctx.arc(px, py, nodeRadius * 2.5, 0, Math.PI * 2);
          ctx.fillStyle = `rgba(${p.color.r}, ${p.color.g}, ${p.color.b}, ${(nodeAlpha * 0.24).toFixed(3)})`;
          ctx.fill();

          ctx.beginPath();
          ctx.arc(px, py, nodeRadius, 0, Math.PI * 2);
          ctx.fillStyle = `rgba(${p.color.r}, ${p.color.g}, ${p.color.b}, ${nodeAlpha.toFixed(3)})`;
          ctx.fill();
        }

        // Periodically spawn telemetry data-packets along active constellation edges
        const spawnInterval = isBurst ? 180 : 520;
        const maxPackets = isBurst ? 14 : 7;
        if (
          candidateEdges.length > 0 &&
          packets.length < maxPackets &&
          now - lastPacketSpawn > spawnInterval
        ) {
          const [aIdx, bIdx] = candidateEdges[Math.floor(Math.random() * candidateEdges.length)];
          const reverse = Math.random() > 0.5;
          packets.push({
            from: reverse ? bIdx : aIdx,
            to: reverse ? aIdx : bIdx,
            t: 0,
            speed: (isBurst ? 0.038 : 0.019) + Math.random() * 0.012,
          });
          lastPacketSpawn = now;
        }

        // Animate & draw edge packets
        for (let k = packets.length - 1; k >= 0; k--) {
          const pkt = packets[k];
          pkt.t += pkt.speed;
          if (pkt.t >= 1) {
            packets.splice(k, 1);
            continue;
          }
          const a = particles[pkt.from];
          const b = particles[pkt.to];
          if (!a || !b) {
            packets.splice(k, 1);
            continue;
          }
          const d = Math.hypot(a._px - b._px, a._py - b._py);
          if (d > maxLinkDistance * 1.25) {
            packets.splice(k, 1);
            continue;
          }

          const x = a._px + (b._px - a._px) * pkt.t;
          const y = a._py + (b._py - a._py) * pkt.t;
          const edgeFade = Math.sin(pkt.t * Math.PI);
          const pktAlpha = edgeFade * 0.85 * routeAlphaScale;

          ctx.beginPath();
          ctx.arc(x, y, 5.2, 0, Math.PI * 2);
          ctx.fillStyle = `rgba(56, 189, 248, ${(pktAlpha * 0.32).toFixed(3)})`;
          ctx.fill();

          ctx.beginPath();
          ctx.arc(x, y, 2.0, 0, Math.PI * 2);
          ctx.fillStyle = `rgba(186, 230, 253, ${pktAlpha.toFixed(3)})`;
          ctx.fill();
        }
      }

      animationFrameId = requestAnimationFrame(animate);
    };

    animationFrameId = requestAnimationFrame(animate);

    return () => {
      cancelAnimationFrame(animationFrameId);
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseleave', handleMouseLeave);
      window.removeEventListener('resize', handleResize);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [enabled, subtleMode]);

  if (!enabled) return null;

  return (
    <div
      className={`cyber-background-container ${subtleMode ? 'cyber-background-console' : ''} ${scanActive ? 'cyber-scan-active' : ''}`}
      aria-hidden="true"
    >
      <div className="aurora-orb orb-1" />
      <div className="aurora-orb orb-2" />
      <div className="aurora-orb orb-3" />

      <div className="cyber-grid-overlay" />
      <div className="cyber-horizon-beam" />

      <canvas ref={canvasRef} className="cyber-canvas" />
    </div>
  );
}
