<script lang="ts">
  import type { Snippet } from "svelte";
  import { Button, Icon, Menu } from "m3-svelte";
  import iconMore from "@ktibow/iconset-material-symbols/more-vert";

  let { label, children }: { label: string; children: Snippet } = $props();
  const id = $props.id();
  let open = $state(false);

  function position(menu: HTMLElement) {
    const trigger = document.getElementById(`${id}-trigger`);
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const width = menu.offsetWidth;
    const height = menu.offsetHeight;
    const left = Math.max(
      8,
      Math.min(rect.right - width, window.innerWidth - width - 8),
    );
    const top =
      rect.bottom + height + 8 <= window.innerHeight
        ? rect.bottom + 4
        : Math.max(8, rect.top - height - 4);
    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;
  }

  function attachMenu(menu: HTMLDivElement) {
    function dismiss(event: Event) {
      const inside =
        event.target instanceof Node && menu.contains(event.target);
      if (!inside && menu.matches(":popover-open")) {
        menu.hidePopover();
      }
    }
    function activate(event: MouseEvent) {
      if ((event.target as Element).closest("button:not(:disabled)")) {
        menu.hidePopover();
      }
    }
    function navigate(event: KeyboardEvent) {
      // Escape cierra el popover nativo, no la herramienta activa de la app.
      if (event.key === "Escape") {
        event.stopPropagation();
        return;
      }
      const buttons = [
        ...menu.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"),
      ];
      const index = buttons.indexOf(
        document.activeElement as HTMLButtonElement,
      );
      let next: number;
      if (event.key === "ArrowDown") next = (index + 1) % buttons.length;
      else if (event.key === "ArrowUp")
        next = (index - 1 + buttons.length) % buttons.length;
      else if (event.key === "Home") next = 0;
      else if (event.key === "End") next = buttons.length - 1;
      else return;
      event.preventDefault();
      buttons[next]?.focus();
    }
    menu.addEventListener("click", activate);
    menu.addEventListener("keydown", navigate);
    window.addEventListener("resize", dismiss);
    window.addEventListener("scroll", dismiss, true);
    return () => {
      menu.removeEventListener("click", activate);
      menu.removeEventListener("keydown", navigate);
      window.removeEventListener("resize", dismiss);
      window.removeEventListener("scroll", dismiss, true);
    };
  }
</script>

<Button
  id="{id}-trigger"
  variant="text"
  iconType="full"
  title={label}
  aria-label={label}
  aria-expanded={open}
  aria-controls="{id}-menu"
  popovertarget="{id}-menu"
  type="button"
>
  <Icon icon={iconMore} />
</Button>
<div
  id="{id}-menu"
  class="popover"
  popover="auto"
  role="group"
  aria-label={label}
  ontoggle={(event) => {
    open = event.newState === "open";
    if (open) {
      position(event.currentTarget);
      event.currentTarget
        .querySelector<HTMLButtonElement>("button:not(:disabled)")
        ?.focus();
    }
  }}
  {@attach attachMenu}
>
  <Menu>{@render children()}</Menu>
</div>

<style>
  .popover {
    position: fixed;
    inset: auto;
    margin: 0;
    padding: 0;
    border: 0;
    border-radius: var(--m3-shape-extra-small);
    background: var(--m3c-surface-container);
    color: var(--m3c-on-surface);
    max-width: calc(100vw - 16px);
    max-height: calc(100dvh - 16px);
    overflow: auto;
    box-shadow: var(--m3-elevation-2);
  }
</style>
