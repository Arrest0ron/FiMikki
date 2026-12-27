import type { Transfer, WorldNode } from '@fimikki/shared';

const triggerNames = ['Action','Touch','Event contact','Automatic','Parallel'];
type Actions = {
  draft:(link:Transfer)=>void;
  load:(link:Transfer)=>void;
  jump:(id:string)=>void;
  pending:boolean;
  removed:Set<string>;
  restore:(id:string)=>void;
};

export function transferPanel(source:WorldNode,nodes:WorldNode[],actions:Actions) {
  const panel=document.createElement('details');
  panel.className='transfer-panel';
  const rooms=new Map(nodes.map(n=>[n.id,n]));
  const unique=new Map<string,Transfer>();
  for (const link of source.transfers ?? []) {
    const {id,x,y,target,tx,ty,trigger,direct}=link;
    const key=[id,x,y,target,tx,ty,trigger,direct].join(',');
    if (unique.get(key)?.evaluation!=='default') unique.set(key,link);
  }
  const heading=document.createElement('summary');
  const list=document.createElement('div');
  const filter=document.createElement('select');
  filter.setAttribute('aria-label','Filter original teleports');
  const counts={ready:0,missing:0,active:0};
  for (const link of unique.values()) {
    const {id,x,y,target,tx,ty,trigger}=link;
    const dest=rooms.get('lmu_'+target);
    const door=source.doors.find(d=>d.gridX===x && d.gridY===y);
    const active=door && door.targetRoomId===dest?.id && (door.landings
      ? Object.values(door.landings).some(([x,y])=>x===tx && y===ty)
      : door.targetGridX===tx && door.targetGridY===ty);
    const state=active?'active':dest?'ready':'missing';
    counts[state]++;
    const row=document.createElement('div');
    row.className='route';
    row.dataset.state=state;
    const text=document.createElement('div');
    const title=document.createElement('strong');
    title.textContent=x+', '+y+' → '+(dest?.name ?? 'Map '+target)+' · '+tx+', '+ty;
    const detail=document.createElement('small');
    detail.textContent='Event '+id+' · '+(triggerNames[trigger] ?? 'Trigger '+trigger)+
      (link.evaluation==='default'?' · Default'+(link.directions?' · Face '+link.directions.join('/'):''):
        link.evaluation==='inactive'?' · Inactive by default':link.direct?' · Direct':' · Review')+(active?' · Connected':door?' · Exit occupied':'');
    text.append(title,detail);
    const action=document.createElement('button');
    action.disabled=!dest && actions.pending;
    if (active && dest) {
      action.textContent='Go to room';
      action.onclick=()=>actions.jump(dest.id);
    } else if (dest) {
      action.textContent='Use endpoints';
      action.onclick=()=>actions.draft(link);
    } else if (actions.removed.has('lmu_'+target)) {
      action.textContent='Restore #'+target;
      action.onclick=()=>actions.restore('lmu_'+target);
    } else {
      action.textContent='Import #'+target;
      action.onclick=()=>actions.load(link);
    }
    row.append(text,action);
    list.append(row);
  }
  heading.textContent='Original teleports · '+unique.size+'  /  '+counts.missing+' unavailable';
  panel.open=unique.size>0;
  filter.add(new Option('All destinations',''));
  filter.add(new Option('Ready to review ('+counts.ready+')','ready'));
  filter.add(new Option('Unavailable ('+counts.missing+')','missing'));
  filter.add(new Option('Connected ('+counts.active+')','active'));
  filter.onchange=()=>{
    for (const row of list.querySelectorAll<HTMLElement>('[data-state]'))
      row.hidden=!!filter.value && filter.value!==row.dataset.state;
  };
  panel.append(heading,filter,list);
  return panel;
}
