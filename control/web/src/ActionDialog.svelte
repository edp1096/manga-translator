<script>
 import {onMount} from 'svelte';
 let {title, oncancel, busy=false, children}=$props();
 let dialog;
 onMount(()=>{
  const trigger=document.activeElement;
  dialog.showModal();
  dialog.querySelector('[data-initial-focus]')?.focus({preventScroll:true});
  return ()=>{
   dialog.close();
   if(trigger?.isConnected)trigger.focus({preventScroll:true});
  };
 });
</script>
<dialog bind:this={dialog} aria-label={title} oncancel={event=>{event.preventDefault();if(!busy)oncancel();}}>
 <h2>{title}</h2>
 {@render children()}
</dialog>
<style>
 dialog{position:fixed;inset:0;margin:auto;box-sizing:border-box;width:min(32rem,calc(100vw - 2rem));max-height:85dvh;overflow:auto;overscroll-behavior:contain;padding:22px;border:1px solid light-dark(#cbd5df,var(--night-control-line));border-radius:14px;color:inherit;background:light-dark(white,var(--night-surface));box-shadow:0 16px 60px #0004}
 dialog::backdrop{background:rgb(10 16 22 / .5)}
 h2{font-size:1.2rem;margin:0 0 14px}
 :global(html:has(dialog[open])){overflow:hidden;scrollbar-gutter:stable}
</style>
