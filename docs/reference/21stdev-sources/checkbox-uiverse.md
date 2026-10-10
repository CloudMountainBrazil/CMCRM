# Checkbox animado (@WhiteNervosa, Uiverse.io — não 21st.dev)

**URL:** https://uiverse.io/WhiteNervosa/green-donkey-82

**Fonte:** **Uiverse.io**, não 21st.dev — primeiro componente deste plano vindo de um marketplace diferente. Registrado aqui mesmo assim (mesma disciplina de proveniência), com o desvio de fonte anotado explicitamente na seção 2 do plano.

**Colado pelo usuário em:** 09/08/2026 (sessão atual, plano `CMCRM_12_PLANO_FIDELIDADE_INTERFACE_v1.0.md`, Fase 11+ template)

**Aviso:** conteúdo colado literal pelo usuário, não reconstruído/resumido. Preservar tal qual ao reutilizar como referência.

**Achado real de geometria (não presente no aviso do autor):** o `path` do contorno (variável `d`) tem pontos de controle fora da `viewBox="0 0 18 18"` (`y: -8`), o que faz o contorno renderizar como um arco quebrado/incompleto em vez do círculo/quadrado arredondado esperado — confirmado reproduzindo o HTML/CSS abaixo, sem nenhuma adaptação, num navegador real (Playwright). O `polyline` do check está correto. Na adaptação real, no design system antes da promoção (`src/components/Checkbox/Checkbox.tsx`), o `path` foi substituído por um círculo matematicamente correto (r=8, centro 9,9, 4 curvas de Bézier), decisão do proprietário do produto — ver seção 6 do plano.

## HTML

```html
<div class="container">
    <input type="checkbox" id="cbx2" style="display: none;">
    <label for="cbx2" class="check">
        <svg width="18px" height="18px" viewBox="0 0 18 18">
            <path d="M 1 9 L 1 9 C 0 -5 3 -8 8 -8 L 9 1 C 14 1 17 5 17 9 L 17 9 c 0 4 -4 8 -8 8 L 9 17 C 5 17 1 14 1 9 L 1 9 Z"></path>
            <polyline points="1 9 7 14 15 4"></polyline>
        </svg>
    </label>
</div>
```

## CSS

```css
/* Variation of work by @mrhyddenn for Radios */

.check {
  cursor: pointer;
  position: relative;
  margin: auto;
  width: 18px;
  height: 18px;
  -webkit-tap-highlight-color: transparent;
  transform: translate3d(0, 0, 0);
}

.check:before {
  content: "";
  position: absolute;
  top: -15px;
  left: -15px;
  width: 48px;
  height: 48px;
  border-radius: 50%;
  background: rgba(34, 50, 84, 0.03);
  opacity: 0;
  transition: opacity 0.2s ease;
}

.check svg {
  position: relative;
  z-index: 1;
  fill: none;
  stroke-linecap: round;
  stroke-linejoin: round;
  stroke: #c8ccd4;
  stroke-width: 1.5;
  transform: translate3d(0, 0, 0);
  transition: all 0.2s ease;
}

.check svg path {
  stroke-dasharray: 60;
  stroke-dashoffset: 0;
}

.check svg polyline {
  stroke-dasharray: 22;
  stroke-dashoffset: 66;
}

.check:hover:before {
  opacity: 1;
}

.check:hover svg {
  stroke: var(--accent-color, #a3e583);
}

#cbx2:checked + .check svg {
  stroke: var(--accent-color, #a3e583);
}

#cbx2:checked + .check svg path {
  stroke-dashoffset: 60;
  transition: all 0.3s linear;
}

#cbx2:checked + .check svg polyline {
  stroke-dashoffset: 42;
  transition: all 0.2s linear;
  transition-delay: 0.15s;
}
```
