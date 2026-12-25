export function createConfettiController(canvas) {
  if (!canvas) {
    return { start() {}, stop() {} };
  }
  const ctx = canvas.getContext('2d');
  let rafId = null;
  let particles = [];
  let running = false;

  const colors = ['#fbbf24', '#f43f5e', '#3b82f6', '#10b981', '#a855f7', '#ffffff'];

  function resize() {
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
  }

  function spawn(count = 150) {
    particles = [];
    for (let i = 0; i < count; i += 1) {
      particles.push({
        x: Math.random() * canvas.width,
        y: Math.random() * canvas.height - canvas.height,
        w: 7 + Math.random() * 9,
        h: 5 + Math.random() * 6,
        vx: (Math.random() - 0.5) * 2.4,
        vy: 2.2 + Math.random() * 3.8,
        rot: Math.random() * Math.PI * 2,
        vRot: (Math.random() - 0.5) * 0.16,
        color: colors[i % colors.length],
      });
    }
  }

  function loop() {
    if (!running) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    for (const p of particles) {
      p.x += p.vx;
      p.y += p.vy;
      p.rot += p.vRot;
      if (p.y > canvas.height + 20) {
        p.y = -20;
        p.x = Math.random() * canvas.width;
      }
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.fillStyle = p.color;
      ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
      ctx.restore();
    }
    rafId = requestAnimationFrame(loop);
  }

  function start() {
    if (running) return;
    running = true;
    canvas.classList.remove('hidden');
    resize();
    spawn(150);
    window.addEventListener('resize', resize);
    loop();
  }

  function stop() {
    if (!running) return;
    running = false;
    if (rafId) cancelAnimationFrame(rafId);
    rafId = null;
    window.removeEventListener('resize', resize);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    canvas.classList.add('hidden');
  }

  return { start, stop };
}
