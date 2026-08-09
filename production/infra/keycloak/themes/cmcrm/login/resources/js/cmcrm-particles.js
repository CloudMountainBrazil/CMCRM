/*
 * Fundo de particulas do tema de login CMCRM (Fase 11.4 Parte B) -- reimplementacao em JS
 * vanilla do "Aether Flow Hero" (21st.dev, docs/reference/21stdev-sources/aether-flow-hero.md),
 * que na versao React usa framer-motion + canvas; aqui nao ha runtime React (tema Keycloak,
 * FreeMarker+estatico). Fisica e densidade fieis ao componente original (contagem de
 * particulas proporcional a area do canvas, empurrao direto de posicao perto do cursor,
 * destaque de linha perto do mouse) -- achado real 09/08/2026 (feedback do proprietario do
 * produto: a primeira versao estava rala demais e nao reagia ao cursor). Cor via
 * --cmcrm-particle-rgb (tokens.css --accent real, nao a paleta roxa fixa do original).
 * Respeita prefers-reduced-motion: desenha 1 frame estatico e nao inicia o loop de animacao.
 */
(function () {
  "use strict";

  function init() {
    var canvas = document.createElement("canvas");
    canvas.id = "cmcrm-particles";
    canvas.setAttribute("aria-hidden", "true");
    document.body.prepend(canvas);

    var ctx = canvas.getContext("2d");
    var reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    var particles = [];
    var MAX_PARTICLES = 220; // teto de performance -- o original nao limita, mas monitores 4K explodiriam a contagem
    var MOUSE_RADIUS = 200; // igual ao original (mouse.radius)
    var rafId = null;
    var mouse = { x: null, y: null };

    function particleColor() {
      var raw = getComputedStyle(document.documentElement)
        .getPropertyValue("--cmcrm-particle-rgb")
        .trim();
      return raw || "29, 95, 194";
    }

    function highlightColor() {
      var raw = getComputedStyle(document.documentElement)
        .getPropertyValue("--cmcrm-particle-highlight-rgb")
        .trim();
      return raw || "255, 255, 255";
    }

    function resize() {
      canvas.width = window.innerWidth;
      canvas.height = window.innerHeight;
    }

    function seed() {
      particles = [];
      // Mesma formula do original: densidade proporcional a area do canvas (w*h/9000),
      // com teto de performance.
      var count = Math.min(MAX_PARTICLES, Math.floor((canvas.width * canvas.height) / 9000));
      for (var i = 0; i < count; i++) {
        var size = 1 + Math.random() * 2;
        particles.push({
          x: size * 2 + Math.random() * Math.max(1, canvas.width - size * 4),
          y: size * 2 + Math.random() * Math.max(1, canvas.height - size * 4),
          dx: Math.random() * 0.4 - 0.2,
          dy: Math.random() * 0.4 - 0.2,
          r: size
        });
      }
    }

    function updateParticle(p) {
      if (p.x > canvas.width || p.x < 0) p.dx = -p.dx;
      if (p.y > canvas.height || p.y < 0) p.dy = -p.dy;

      // Empurrao direto de posicao perto do cursor -- mesma mecanica do original (nao e
      // fisica de velocidade/atrito, e um deslocamento imediato por frame enquanto o
      // cursor estiver dentro do raio), da a sensacao "reativa" que o componente original tem.
      if (mouse.x !== null && mouse.y !== null) {
        var dx = mouse.x - p.x;
        var dy = mouse.y - p.y;
        var dist = Math.sqrt(dx * dx + dy * dy);
        if (dist < MOUSE_RADIUS + p.r && dist > 0) {
          var force = (MOUSE_RADIUS - dist) / MOUSE_RADIUS;
          p.x -= (dx / dist) * force * 5;
          p.y -= (dy / dist) * force * 5;
        }
      }

      p.x += p.dx;
      p.y += p.dy;
    }

    function connect() {
      var rgb = particleColor();
      var hi = highlightColor();
      var linkDistSq = (canvas.width / 7) * (canvas.height / 7);
      for (var a = 0; a < particles.length; a++) {
        for (var b = a + 1; b < particles.length; b++) {
          var dx2 = particles[a].x - particles[b].x;
          var dy2 = particles[a].y - particles[b].y;
          var distSq = dx2 * dx2 + dy2 * dy2;
          if (distSq < linkDistSq) {
            var opacity = Math.max(0, Math.min(1, 1 - distSq / 20000));
            var nearMouse = false;
            if (mouse.x !== null) {
              var mdx = particles[a].x - mouse.x;
              var mdy = particles[a].y - mouse.y;
              nearMouse = Math.sqrt(mdx * mdx + mdy * mdy) < MOUSE_RADIUS;
            }
            ctx.strokeStyle = "rgba(" + (nearMouse ? hi : rgb) + ", " + opacity + ")";
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(particles[a].x, particles[a].y);
            ctx.lineTo(particles[b].x, particles[b].y);
            ctx.stroke();
          }
        }
      }
    }

    function step() {
      var rgb = particleColor();
      ctx.clearRect(0, 0, canvas.width, canvas.height);

      if (!reduceMotion) {
        for (var i = 0; i < particles.length; i++) {
          updateParticle(particles[i]);
        }
      }

      connect();

      for (var j = 0; j < particles.length; j++) {
        var pt = particles[j];
        ctx.fillStyle = "rgba(" + rgb + ", 0.85)";
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, pt.r, 0, Math.PI * 2);
        ctx.fill();
      }

      if (!reduceMotion) {
        rafId = window.requestAnimationFrame(step);
      }
    }

    resize();
    seed();
    step();

    var resizeTimer = null;
    window.addEventListener("resize", function () {
      window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(function () {
        resize();
        seed();
        if (reduceMotion && rafId === null) {
          step();
        }
      }, 200);
    });

    // canvas tem pointer-events:none (cmcrm.css) para nunca bloquear cliques no formulário
    // -- por isso o listener fica na window, que continua recebendo mousemove normalmente.
    window.addEventListener("mousemove", function (event) {
      mouse.x = event.clientX;
      mouse.y = event.clientY;
      if (reduceMotion && rafId === null) {
        step();
      }
    });
    window.addEventListener("mouseleave", function () {
      mouse.x = null;
      mouse.y = null;
    });

    window
      .matchMedia("(prefers-reduced-motion: reduce)")
      .addEventListener("change", function (event) {
        reduceMotion = event.matches;
        if (reduceMotion && rafId !== null) {
          window.cancelAnimationFrame(rafId);
          rafId = null;
          step();
        } else if (!reduceMotion && rafId === null) {
          step();
        }
      });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
