import type { WorldNode } from '@fimikki/shared';

type Point = { x:number; y:number };
const W=200, H=64;
const key='fimikki.graph.positions.v1';
const svgNS='http://www.w3.org/2000/svg';

// Preserve ordinary clicks, including keyboard activation, until an actual drag starts.
export function draggable(surface:HTMLElement, start:(target:HTMLElement)=> (dx:number,dy:number)=>void,
  finish=()=>{}) {
  let drag:ReturnType<typeof start>|undefined;
  let pointer=-1, x=0, y=0, moved=false;
  surface.addEventListener('pointerdown',e=>{
    if (e.button!==0 || !e.isPrimary || pointer!==-1) return;
    pointer=e.pointerId;
    x=e.clientX; y=e.clientY; moved=false;
    drag=start(e.target as HTMLElement);
  });
  surface.addEventListener('pointermove',e=>{
    if (pointer!==e.pointerId || !drag) return;
    const dx=e.clientX-x, dy=e.clientY-y;
    if (!moved && Math.hypot(dx,dy)<4) return;
    if (!moved) {
      surface.setPointerCapture(pointer);
      surface.classList.add('dragging');
      moved=true;
    }
    drag(dx,dy);
  });
  const end=(e:PointerEvent)=>{
    if (e.pointerId!==pointer) return;
    if (moved) finish();
    pointer=-1; drag=undefined;
    surface.classList.remove('dragging');
  };
  surface.addEventListener('pointerup',end);
  surface.addEventListener('pointercancel',end);
  surface.addEventListener('lostpointercapture',end);
  surface.addEventListener('pointerleave',e=>{ if (!moved) end(e); });
  surface.addEventListener('click',e=>{
    if (moved && e.detail) { e.preventDefault(); e.stopPropagation(); }
  },true);
}

function control(text:string,run:()=>void,title=text) {
  const b=document.createElement('button');
  b.textContent=text; b.title=title; b.onclick=run;
  return b;
}

export class GraphView {
  private positions=new Map<string,Point>();
  private scale=1;
  private pan:Point={x:0,y:0};
  private initialized=false;
  private wide=false;
  private largeMaps=false;

  constructor() {
    try {
      const entries=JSON.parse(localStorage.getItem(key) ?? '[]');
      for (const [id,p] of entries)
        if (typeof id==='string' && Number.isFinite(p.x) && Number.isFinite(p.y)) this.positions.set(id,p);
    } catch { /* Session-only layout when browser storage is unavailable. */ }
  }

  private persist() {
    try { localStorage.setItem(key,JSON.stringify([...this.positions])); } catch {}
  }

  render(nodes:WorldNode[],active:string,select:(id:string)=>void) {
    const panel=document.createElement('div');
    panel.className='graph-panel';
    const tools=document.createElement('div');
    tools.className='graph-tools';
    const view=document.createElement('div');
    view.className='graph-viewport';
    view.tabIndex=0;
    view.setAttribute('aria-label','World graph. Drag to pan, scroll to zoom, drag rooms to arrange.');
    const board=document.createElement('div');
    board.className='graph-board';
    const svg=document.createElementNS(svgNS,'svg');
    svg.setAttribute('width','1'); svg.setAttribute('height','1');
    svg.innerHTML='<defs><marker id="route-tip" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path fill="#ace7d6" d="M0 0 L10 5 L0 10Z"/></marker></defs>';
    board.append(svg);
    view.append(board);
    panel.append(tools,view);

    const points=new Map<string,Point>();
    const items=new Map<string,HTMLButtonElement>();
    const levels=[...new Set(nodes.map(n=>n.depth))].sort((a,b)=>a-b);
    // Wrap crowded depth groups so unconnected imports don't form one tall strip.
    const rows=new Map<number,number>();
    const rowLimit=Math.max(5,Math.ceil(Math.sqrt(nodes.length*2.5)));
    const columns=new Map<number,number>();
    let column=0;
    for (const depth of levels) {
      columns.set(depth,column);
      column+=Math.ceil(nodes.filter(n=>n.depth===depth).length/rowLimit);
    }
    for (const n of nodes) {
      const row=rows.get(n.depth)??0;
      rows.set(n.depth,row+1);
      const p={x:(columns.get(n.depth)!+Math.floor(row/rowLimit))*(W+110),y:(row%rowLimit)*(H+24)};
      points.set(n.id,this.positions.get(n.id)??p);
      const b=control('',()=>select(n.id),n.name+' · Depth '+n.depth+' · Absurdity '+n.oddity);
      b.dataset.room=n.id;
      b.className=n.id===active?'active':'';
      const img=document.createElement('img');
      img.draggable=false; img.alt='';
      img.loading='lazy';
      if (n.image) img.src=n.image;
      const name=document.createElement('strong');
      name.textContent=n.name;
      const info=document.createElement('small');
      info.textContent='D'+n.depth+' · '+n.doors.length+(n.doors.length===1?' exit':' exits');
      b.append(img,name,info);
      items.set(n.id,b);board.append(b);
    }

    const edges: Array<()=>void>=[];
    for (const n of nodes) {
      const activeTargets=new Set(n.doors.map(d=>d.targetRoomId));
      const originals=(n.transfers ?? []).map(t=>'lmu_'+t.target);
      for (const id of new Set([...originals,...activeTargets])) {
        if (!points.has(id)) continue;
        const path=document.createElementNS(svgNS,'path');
        path.setAttribute('fill','none');
        path.setAttribute('stroke',n.id===active?'#98f8cf':id===active?'#c4b0fe':'#716a90');
        path.setAttribute('stroke-width',n.id===active?'3':'2');
        if (!activeTargets.has(id)) {
          path.setAttribute('stroke-dasharray','6 6');
          path.setAttribute('stroke',n.id===active?'#ceadff':'#665376');
        }
        path.setAttribute('marker-end','url(#route-tip)');
        svg.append(path);
        edges.push(()=>{
          const a=points.get(n.id)!, b=points.get(id)!;
          const sign=b.x>=a.x?1:-1;
          const x=a.x+(sign>0?W:0), y=a.y+H/2-6*sign;
          const u=b.x+(sign>0?0:W), v=b.y+H/2-6*sign;
          const bend=Math.max(42,Math.abs(u-x)*0.45)*sign;
          if (Math.abs(b.x-a.x)<W+20) {
            const side=b.y>=a.y?W:0;
            const arc=(side?1:-1)*(60+Math.min(110,Math.abs(v-y)*0.2));
            const start=a.x+side,end=b.x+side;
            path.setAttribute('d','M'+start+' '+y+' C'+(start+arc)+' '+(y-14)+' '+(end+arc)+' '+(v+21)+' '+end+' '+(v+10));
          } else path.setAttribute('d','M'+x+' '+y+' C'+(x+bend)+' '+y+' '+(u-bend)+' '+v+' '+u+' '+v);
        });
      }
    }
    const place=()=>{
      for (const [id,item] of items) {
        const p=points.get(id)!;
        item.style.transform='translate('+p.x+'px,'+p.y+'px)';
      }
      edges.forEach(draw=>draw());
    };
    place();
    const percent=control('',()=>zoom(1),'Reset zoom');
    const draw=()=>{
      board.style.transform='translate('+this.pan.x+'px,'+this.pan.y+'px) scale('+this.scale+')';
      view.style.backgroundPosition=this.pan.x+'px '+this.pan.y+'px';
      percent.textContent=Math.round(this.scale*100)+'%';
    };
    const zoom=(level:number,x=view.clientWidth/2,y=view.clientHeight/2)=>{
      const next=Math.max(0.05,Math.min(3,level));
      const ratio=next/this.scale;
      this.pan={x:x-(x-this.pan.x)*ratio,y:y-(y-this.pan.y)*ratio};
      this.scale=next;draw();
    };
    const center=(id:string)=>{
      const p=points.get(id)!;
      this.pan={x:view.clientWidth/2-(p.x+W/2)*this.scale,y:view.clientHeight/2-(p.y+H/2)*this.scale};
      draw();
    };
    const fit=()=>{
      const xs=[...points.values()].map(p=>p.x),ys=[...points.values()].map(p=>p.y);
      const x=Math.min(...xs),y=Math.min(...ys);
      const w=Math.max(...xs)+W-x,h=Math.max(...ys)+H-y;
      this.scale=Math.max(0.05,Math.min(1.3,view.clientWidth/(w+180),view.clientHeight/(h+60)));
      this.pan={x:(view.clientWidth-w*this.scale)/2-x*this.scale,y:(view.clientHeight-h*this.scale)/2-y*this.scale};
      draw();
    };
    const find=document.createElement('select');
    find.setAttribute('aria-label','Jump to room');
    for (const node of nodes) find.add(new Option(node.name,node.id));
    find.value=active;
    find.onchange=()=>{this.scale=1;center(find.value);select(find.value);};
    const expand=control('',()=>{
      this.wide=!this.wide;this.largeMaps=false;resize();center(active);
    });
    const enlargeMaps=control('',()=>{
      this.largeMaps=!this.largeMaps;this.wide=false;resize();center(active);
    });
    const resize=()=>{
      panel.classList.toggle('large-maps',this.largeMaps);
      enlargeMaps.textContent=this.largeMaps?'Split view':'Larger maps';
      panel.classList.toggle('expanded',this.wide);
      expand.textContent=this.wide?'Show editor':'Expand';
    };
    resize();
    tools.append(find,control('−',()=>zoom(this.scale/1.2),'Zoom out'),percent,
      control('+',()=>zoom(this.scale*1.2),'Zoom in'),control('Fit all',fit),
      control('Center',()=>{this.scale=1;center(active);}),
      control('Auto layout',()=>{
        this.positions.clear();this.persist();this.initialized=false;select(active);
      },'Reset local room positions to depth columns'),expand,enlargeMaps);
    view.onwheel=e=>{
      e.preventDefault();
      const bounds=view.getBoundingClientRect();
      zoom(this.scale*Math.exp(-Math.max(-240,Math.min(240,e.deltaY))*0.002),e.clientX-bounds.left,e.clientY-bounds.top);
    };
    view.onkeydown=e=>{
      const delta:Record<string,number[]>={ArrowLeft:[60,0],ArrowRight:[-60,0],ArrowUp:[0,60],ArrowDown:[0,-60]};
      const move=delta[e.key];
      if (!move) return;
      e.preventDefault();this.pan.x+=move[0];this.pan.y+=move[1];draw();
    };
    draggable(view,target=>{
      const id=target.closest('button')?.dataset.room;
      const start=id ? points.get(id)! : this.pan;
      return (dx,dy)=>{
        if (!id) {this.pan={x:start.x+dx,y:start.y+dy};draw();return;}
        const p={x:start.x+dx/this.scale,y:start.y+dy/this.scale};
        this.positions.set(id,p);points.set(id,p);place();
      };
    },()=>this.persist());
    draw();
    requestAnimationFrame(()=>{
      if (!view.isConnected || this.initialized) return;
      this.initialized=true;
      fit();
      if (this.scale<0.7) {this.scale=1;center(active);}
    });
    return panel;
  }
}
