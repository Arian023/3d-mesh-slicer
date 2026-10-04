<script lang="ts">
  // Fila de slider con etiqueta, valor formateado y botón de restablecer.
  // El clic central sobre la fila también restaura el valor por defecto.
  import { Button, Slider, Icon } from "m3-svelte";
  import iconReset from "@ktibow/iconset-material-symbols/restart-alt";

  let {
    label,
    hint,
    value = $bindable(),
    min,
    max,
    step = 1,
    defaultValue,
    format,
    onreset,
  }: {
    label: string;
    hint?: string;
    value: number;
    min: number;
    max: number;
    step?: number | "any";
    /** Valor al que vuelve el botón ↺ (y el clic central). */
    defaultValue: number;
    format?: (n: number) => string;
    onreset: () => void;
  } = $props();
  const hintId = $props.id();

  function onAux(e: MouseEvent & { currentTarget: HTMLElement }) {
    if (e.button !== 1) return;
    e.preventDefault();
    onreset();
  }

  /** Evita el autoscroll del navegador al pulsar el botón central. */
  function killAutoscroll(e: MouseEvent) {
    if (e.button === 1) e.preventDefault();
  }

  const defaultLabel = $derived(
    format ? format(defaultValue) : String(defaultValue),
  );
</script>

<div
  class="slider-row"
  title={hint}
  role="presentation"
  onauxclick={onAux}
  onmousedown={killAutoscroll}
>
  <span class="slider-head">
    <span>{label}</span>
    <Button
      variant="text"
      size="xs"
      iconType="full"
      title="Restablecer ({defaultLabel})"
      aria-label="Restablecer {label}"
      onclick={onreset}
    >
      <Icon icon={iconReset} />
    </Button>
  </span>
  <Slider
    bind:value
    {min}
    {max}
    {step}
    {format}
    title={hint}
    aria-label={label}
    aria-describedby={hint ? hintId : undefined}
  />
  {#if hint}
    <span id={hintId} hidden>{hint}</span>
  {/if}
</div>

<style>
  .slider-row {
    display: flex;
    flex-direction: column;
    gap: 0.1rem;
    font-size: 0.85rem;
  }
  .slider-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.25rem;
  }
  .slider-head :global(.m3-container) {
    flex-shrink: 0;
  }
</style>
