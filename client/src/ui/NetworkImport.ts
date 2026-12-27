import type { NetworkPlan, WorldNode } from '@fimikki/shared';

function tag<K extends keyof HTMLElementTagNameMap>(kind:K,text='') {
  const item=document.createElement(kind);
  item.textContent=text;
  return item;
}

export class NetworkImport {
  start=0;
  depth=1;
  plan?:NetworkPlan;
  committed=false;
  progress='';

  choose(id:number) {
    this.start=id;
    this.plan=undefined;
    this.progress='';
    this.committed=false;
  }

  show(view:HTMLElement,nodes:WorldNode[],removed:{id:string}[],busy:boolean,send:(commit:boolean)=>void,open:(id:number)=>void) {
    const title=tag('h2','Import connected maps');
    const info=tag('p','Follow outgoing teleports from a starting map. Depth 0 includes only the starting room. Each additional level follows one more teleport.');
    const form=tag('div');
    form.className='bar';
    const scan=tag('button','Scan routes');
    scan.className='accent';
    const start=tag('input'),depth=tag('input');
    const results=tag('div');
    results.className='network-results';
    for (const [input,label,min,value] of [[start,'Starting map',1,this.start],[depth,'Depth',0,this.depth]] as const) {
      input.type='number'; input.min=String(min); input.step='1';
      input.value=value>=min ? String(value) : '';
      input.required=true; input.disabled=busy;
      input.setAttribute('aria-label',label);
      const field=tag('label',label+' ');
      field.append(input);
      form.append(field);
      input.oninput=()=>{
        this.choose(start.valueAsNumber);
        this.depth=depth.valueAsNumber;
        scan.disabled=!start.validity.valid || !depth.validity.valid;
        results.replaceChildren();
      };
    }
    scan.disabled=busy || !start.validity.valid || !depth.validity.valid;
    scan.onclick=()=>send(false);
    form.append(scan);
    view.append(title,info,form,results);
    if (busy) {
      results.append(tag('p',this.progress || 'Waiting for the current operation…'));
      return;
    }
    const plan=this.plan;
    if (!plan) return;
    const archived=new Set(removed.map(m=>m.id));
    const failed=plan.maps.filter(m=>m.error);
    const fresh=plan.maps.filter(m=>!m.existing && !m.error);
    const existing=plan.maps.length-failed.length-fresh.length;
    const summary=tag('div');
    summary.className='network-summary';
    summary.append(tag('strong',fresh.length+(this.committed?' added':' new')+' · '+existing+' reused · '+failed.length+' unavailable'));
    if (plan.maps.some(m=>archived.has('lmu_'+m.id)))
      summary.append(tag('p','Removed rooms stay out of this world. Restore them from My rooms to reconnect their routes.'));
    const roomIds=new Set(plan.maps.map(m=>'lmu_'+m.id));
    const active=nodes.filter(n=>roomIds.has(n.id)).reduce((count,n)=>count+n.doors.filter(d=>
      d.id.startsWith('transfer_') && roomIds.has(d.targetRoomId)).length,0);
    summary.append(tag('p',plan.transfers+' recorded transfer paths within range'+
      (this.committed?' · '+active+' active original doors':'')));
    summary.append(tag('p','Touch exits activate on entry. Use Z beside blue action or wall exits. Default switches, variables and facing can resolve alternate routes. Unresolved choices and blocked arrivals stay available for review. Existing edits and disabled doors are kept.'));
    if (!this.committed) {
      const apply=tag('button',fresh.length?'Import '+fresh.length+' and connect':'Connect existing rooms');
      apply.disabled=!fresh.length && !existing;
      apply.className='accent';
      apply.onclick=()=>send(true);
      summary.append(apply);
    } else {
      const graph=tag('button','Open world graph');
      const root=nodes.find(n=>n.id==='lmu_'+plan.start) ?? nodes.find(n=>roomIds.has(n.id));
      graph.disabled=!root;
      graph.onclick=()=>root && open(Number(root.id.slice(4)));
      summary.append(graph);
    }
    results.append(summary);
    const levels=new Map<number,typeof plan.maps>();
    for (const map of plan.maps) {
      if (!levels.has(map.level)) levels.set(map.level,[]);
      levels.get(map.level)!.push(map);
    }
    for (const [level,maps] of levels) {
      const group=tag('details');
      group.open=maps.length<20 || maps.some(m=>m.error);
      group.append(tag('summary','Depth '+level+' · '+maps.length+(maps.length===1?' map':' maps')));
      for (const map of maps) {
        const row=tag('div');
        row.className='route';
        const text=tag('div');
        text.append(tag('strong','#'+map.id+'  '+(map.name??'')));
        const neighbors=map.targets.filter(id=>roomIds.has('lmu_'+id));
        if (neighbors.length) text.append(tag('small',' → '+neighbors.join(', ')));
        const status=tag('span',map.error ?? (archived.has('lmu_'+map.id)?'Removed':map.existing?'Existing':this.committed?'Imported':'New'));
        if (map.error) status.className='network-error';
        row.append(text,status);
        group.append(row);
      }
      results.append(group);
    }
  }
}
