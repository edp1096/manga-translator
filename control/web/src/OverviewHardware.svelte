<script>
 import Icon from './Icon.svelte';

 let {state, bytes, showStorageAction, openStorage} = $props();
 const cpu = $derived(state?.hardware?.cpu);
 const gpus = $derived(state?.hardware?.gpus ?? []);
 const system = $derived(state?.system);
 const memory = value => value == null ? '확인 불가' : bytes(value);
 const cpuCount = value => value > 0 ? value + '개' : '확인 불가';
 const memoryStatusText = {ample:'여유 있음', near:'포화 임박', critical:'여유 부족', full:'사용 가능 용량 없음'};
 function usedFromAvailable(total, available) {
  if (total > 0 && available != null && available >= 0 && available <= total) return total - available;
  return null;
 }
 function usageRatio(used, total) {
  const usedText = bytes(used);
  if (!(total > 0)) return usedText;
  const totalText = bytes(total);
  const [amount, unit] = usedText.split(' ');
  const usedLabel = used === 0 || totalText.endsWith(' ' + unit) ? amount : usedText;
  return usedLabel + ' / ' + totalText;
 }
 function memoryStatus(used, total, available) {
  const remaining = available != null && available >= 0 && available <= total ? available : total - used;
  if (remaining === 0) return 'full';
  if (remaining <= total / 10) return 'critical';
  return remaining <= total / 5 ? 'near' : 'ample';
 }
</script>

{#snippet usage(label, total, available, reportedUsed)}
 {@const used=reportedUsed ?? usedFromAvailable(total, available)}
 {#if used != null || total > 0 || available != null}
  <p class="resource-reading memory-reading">
   {#if used != null}
    <span><strong>{usageRatio(used, total)}</strong> 사용</span>
   {:else if total > 0}
    <span><strong>{bytes(total)}</strong> 전체</span>
   {/if}
   <span>{available == null ? '가능 용량 확인 불가' : bytes(available) + ' 가능'}</span>
  </p>
 {:else}
  <p>메모리 용량 확인 불가</p>
 {/if}
 {#if total > 0 && used != null && used >= 0 && used <= total}
  {@const status=memoryStatus(used, total, available)}
  {@const valueText=usageRatio(used, total) + ' 사용 · ' + memoryStatusText[status]}
  <meter data-status={status} aria-label={label + ' 사용량'} aria-valuetext={valueText} title={valueText} min="0" max={total} value={used}></meter>
 {/if}
{/snippet}

<section class="card hardware" aria-labelledby="hardware-title">
 <h2 id="hardware-title">하드웨어 및 저장 공간</h2>
 <div class="hardware-grid">
  <article class="device" data-accent="blue">
   <h3><Icon name="cpu" size={16}/>CPU</h3>
   <strong>{cpu?.name || (state ? '모델명 확인 불가' : '확인 중')}</strong>
   {#if cpu?.board && cpu.board !== cpu.name}<p>{cpu.board}</p>{/if}
   {#if cpu}
    <p>논리 CPU {cpuCount(cpu.logical)} · 물리 코어 {cpuCount(cpu.physical)}</p>
    {#if cpu.performance > 0}<p>성능 코어 {cpuCount(cpu.performance)}</p>{/if}
    <p>처리 스레드 {cpuCount(state.settings.threads)}{state.settings.threadsAuto?' (자동)':''} · 권장 {cpuCount(cpu.recommendedThreads)}</p>
   {/if}
  </article>
  <article class="device" data-accent="teal">
   <h3><Icon name="activity" size={16}/>시스템 RAM</h3>
   {#if system?.memoryTotal > 0}
    {@render usage('시스템 RAM', system.memoryTotal, system.memoryAvailable)}
   {:else}<p>{state?'메모리 확인 불가':'확인 중'}</p>{/if}
  </article>
  <article class="device" data-accent="violet">
   <h3><Icon name="grid" size={16}/>GPU</h3>
   {#each gpus as gpu (gpu.id)}
    <div class="gpu">
     <strong>{gpu.name}</strong>
     {#if gpu.memoryKind==='shared'}
      <p>시스템 RAM 공유</p>
     {:else}
      <p>{gpu.memoryKind==='dedicated'?'전용 VRAM':'GPU 메모리'}</p>
      {@render usage(gpu.name + ' 메모리', gpu.memoryTotal, gpu.memoryFree, gpu.memoryUsed)}
     {/if}
    </div>
   {:else}
    <p>{!state||state.hardware?.gpuStatus==='probing'?'GPU 확인 중':'확인된 GPU 없음'}</p>
   {/each}
  </article>
  <article class="device" data-accent="amber">
   <h3><Icon name="disk" size={16}/>저장 공간</h3>
   {#if system}<p class="resource-reading"><strong>{memory(system.diskFree)}</strong> 사용 가능</p>{:else}<p>확인 중</p>{/if}
   {#if state?.root}<p class="storage-path" title={state.root}>{state.root}</p>{/if}
   {#if showStorageAction && state?.root}<button class="text-button" onclick={openStorage}>데이터 폴더 열기<Icon name="external" size={14}/></button>{/if}
  </article>
 </div>
</section>

<style>
 .hardware{margin-bottom:16px;padding:16px 20px;container:hardware / inline-size}
 h2{font-size:14px;margin-bottom:12px}
 .hardware-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,222px),1fr));align-items:start;gap:8px}
 /* Equalize heights when there is room for at least two 222px cards and their gap. */
 @container hardware (min-width:452px){
  .hardware-grid{align-items:stretch;grid-auto-rows:1fr}
 }
 .device{padding:11px 12px;border:1px solid var(--border);border-radius:7px;min-width:0;overflow-wrap:anywhere;background:var(--panel-inset)}
 .device h3{display:flex;align-items:center;gap:7px;font-size:13px;margin-bottom:8px}
 .device h3 :global(svg){color:var(--accent-ink)}
 .device p{font-size:12px;color:light-dark(#576773,var(--night-secondary));line-height:1.5;margin-top:3px}
 .device strong{font-size:12px}
 .resource-reading strong{font-size:15px;color:var(--ink)}
 .memory-reading{display:flex;flex-wrap:wrap;align-items:baseline;gap:2px 8px}
 .memory-reading>span{white-space:nowrap}
 meter{--meter-fill:var(--teal-ink);display:block;width:100%;height:8px;margin-top:6px;appearance:none;background:none}
 meter[data-status="near"]{--meter-fill:var(--amber-ink)}
 meter[data-status="critical"],meter[data-status="full"]{--meter-fill:var(--danger-ink)}
 meter::-webkit-meter-bar{border:0;background:var(--border);border-radius:8px}
 meter::-webkit-meter-optimum-value{background:var(--meter-fill);border-radius:8px}
 meter::-moz-meter-bar{background:var(--meter-fill);border-radius:8px}
 .gpu+.gpu{border-top:1px solid var(--border);margin-top:8px;padding-top:8px}
 .storage-path{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
 .device button{margin-top:6px}
</style>
