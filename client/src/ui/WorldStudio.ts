import { type MapPreview, registerSheet, ROOMS, type ServerMessage, type World, type WorldEdit, type WorldNode } from '@fimikki/shared';
import type { Game } from '../game/Game.js';
import { NetworkImport } from './NetworkImport.js';
import { musicEditor } from './MusicEditor.js';
import { transferPanel } from './Transfers.js';
import type { Transfer } from '@fimikki/shared';
import { GraphView, draggable } from './GraphView.js';
import './studio.css';

function el<K extends keyof HTMLElementTagNameMap>(tag:K,text='',cls='') {
  const item = document.createElement(tag);
  item.textContent = text;
  item.className = cls;
  return item;
}
function button(label:string,click:()=>void,cls='') {
  const item = el('button',label,cls);
  item.onclick = click;
  return item;
}
function picture(url:string) {
  const img = el('img');
  img.alt = '';
  img.draggable = false;
  img.loading = 'lazy';
  img.src = url;
  return img;
}
type Reply = Extract<ServerMessage,{type:'world'|'library'|'previews'|'studio_notice'|'network_plan'|'network_progress'}>;
const modes = ['My rooms','Browse','Connected import','World graph'] as const;

export class WorldStudio {
  readonly dialog = el('dialog','','studio');
  private world:World = {nodes:[],sheets:[],revision:0};
  private mode:typeof modes[number] = 'My rooms';
  private library?:[number,string][];
  private cache = new Map<number,MapPreview>();
  private pending = false;
  private search = el('input');
  private page = 0;
  private view = el('section');
  private notice = el('footer');
  private nav = el('nav');
  private networkImport=new NetworkImport();
  private graphView=new GraphView();
  private from = 'lower_room';
  private to = '';
  private origin?:number[];
  private arrival?:number[];
  private transfer?:Transfer;
  private importing?:{source:string;link:Transfer};

  constructor(private game:Game) {
    const header = el('header');
    header.append(el('strong','World studio'),this.nav,button('Close',()=>this.dialog.close()));
    this.dialog.append(header,this.view,this.notice);
    document.body.append(this.dialog);
    this.dialog.addEventListener('close',()=>this.game.audio.endPreview());
    this.search.placeholder = 'Search  ·  map number or name';
    this.search.type = 'search';
    this.search.oninput = () => {this.page=0; this.browse();};
  }

  reset() { this.importing=undefined; this.pending=false; this.library=undefined; this.cache.clear(); }
  open() {
    this.game.ui.closePlacementMenus();
    this.game.mapEditor.close();
    this.dialog.showModal();
    this.render();
  }

  receive(msg:Reply) {
    if (msg.type==='network_progress') {
      this.networkImport.progress='Rendering '+msg.index+' of '+msg.total+' · Map '+msg.id;
      if (this.mode==='Connected import') this.render();
      return;
    }
    if (msg.type==='world') {
      this.world = msg.world;
      this.game.audio.updateMusic(this.world.nodes);
      const removed=this.world.removed ?? [];
      if (removed.some(m=>m.id===this.from || m.id===this.to)) {
        if (removed.some(m=>m.id===this.from)) this.from='lower_room';
        this.to='';
        this.origin=this.arrival=this.transfer=undefined;
      }
      const source=this.world.nodes.find(n=>n.id===this.from);
      const target=this.world.nodes.find(n=>n.id===this.to);
      if (this.origin && target && source?.doors.some(d=>d.gridX===this.origin?.[0] &&
          d.gridY===this.origin?.[1] && d.targetRoomId===target.id &&
          d.targetGridX===(this.arrival?.[0] ?? target.spawnX) && d.targetGridY===(this.arrival?.[1] ?? target.spawnY))) {
        this.origin=this.arrival=this.transfer=undefined;
      }
      for (const sheet of this.world.sheets) registerSheet(sheet);
      this.game.mapEditor.refreshSheets();
      for (const node of this.world.nodes) {
        if (ROOMS[node.id]) ROOMS[node.id].doors = node.doors;
        const room = this.game.currentRoom;
        if (room?.id===node.id) {
          room.doors = node.doors;
          this.game.roomRenderer.render();
        }
      }
    } else {
      this.pending = false;
      if (msg.type==='network_plan') {
        this.networkImport.plan=msg.plan;
        this.networkImport.committed=msg.committed;
        this.networkImport.progress='';
      }
      if (msg.type==='library') this.library=msg.rows;
      if (msg.type==='previews') {
        for (const id of msg.ids) this.cache.set(id,msg.images[id] ?? {error:'No response from converter'});
        while (this.cache.size>96) this.cache.delete(this.cache.keys().next().value!);
      }
      if (msg.type==='studio_notice') {
        if (msg.failed) {
          if (this.importing) {
            this.importing=undefined;
            this.render();
          }
          if (this.mode==='Connected import') this.render();
          this.notice.textContent = msg.message;
          this.view.querySelectorAll<HTMLButtonElement>('.import').forEach(b=>b.disabled=false);
          return;
        }
        if (msg.id && this.importing?.link.target===msg.id) {
          const {source,link}=this.importing;
          this.importing=undefined;
          if (this.mode==='World graph' && this.from===source) this.draft(link);
          else this.render();
          return;
        }
        if (msg.id) { this.mode='My rooms'; this.select('lmu_'+msg.id); }
        this.render();
        this.notice.textContent = msg.message;
        return;
      }
    }
    this.render();
  }

  private render() {
    if (!this.dialog.open) return;
    this.nav.replaceChildren(...modes.map(m=>button(m,()=>{
      this.mode=m; this.render();
    },m===this.mode?'active':'')));
    this.dialog.classList.toggle('graph-mode',this.mode==='World graph');
    this.game.audio.endPreview();
    this.view.replaceChildren();
    this.notice.textContent='';
    if (this.mode==='Connected import') {
      this.networkImport.show(this.view,this.world.nodes,this.world.removed ?? [],this.pending,commit=>{
        const {start,depth}=this.networkImport;
        this.pending=true;
        this.networkImport.progress=commit?'Preparing shared import…':'Scanning original transfers…';
        this.game.network.send({type:'map_network',start,depth,commit});
        this.render();
      },id=>{this.mode='World graph';this.select('lmu_'+id);});
      this.notice.textContent='Scan is read-only. Import updates the shared catalog and doors for everyone.';
      return;
    }
    if (this.mode==='Browse') return this.browse();
    if (this.mode==='World graph') return this.graph();
    const grid = el('div','','cards');
    for (const node of this.world.nodes.filter(n=>n.id.startsWith('lmu_'))) {
      const card = el('article');
      const visit = button('Visit',()=>{
        this.dialog.close();
        this.game.network.send({type:'visit_map',mapId:node.id});
      },'accent');
      card.append(picture(node.image!),el('strong',node.name),
        el('small',node.width+' × '+node.height+'   ·   Depth '+node.depth+'   ·   Absurdity '+node.oddity),
        visit,button('Edit routes',()=>{ this.mode='World graph'; this.select(node.id); }));
      const remove=button('Remove',()=>{
        if (confirm('Remove '+node.name+' from this world for everyone? Its doors will disappear. You can restore the room, layout and routes in My rooms.'))
          this.edit({kind:'remove_map',from:node.id});
      },'remove-map');
      remove.disabled=this.game.currentRoom?.id===node.id;
      if (remove.disabled) remove.title='Leave this room before removing it';
      card.append(this.connectedButton(Number(node.id.slice(4))),remove);
      if (node.importNote) card.append(el('small',node.importNote));
      grid.append(card);
    }
    if (!grid.children.length) grid.append(button('Browse the source maps',()=>{ this.mode='Browse'; this.render(); }));
    const removed=this.world.removed ?? [];
    if (removed.length) {
      const archive=el('details','','transfer-panel');
      archive.append(el('summary','Removed maps · '+removed.length));
      for (const map of removed) {
        const row=el('div','','route');
        row.append(map.name,this.restoreButton(map.id));
        archive.append(row);
      }
      this.view.append(archive);
    }
    this.view.append(grid);
    this.notice.textContent = this.world.sheets.length+' chipsets available in Tiles   ·   P returns home';
  }

  private restoreButton(id:string) {
    return button('Restore',()=>this.edit({kind:'restore_map',from:id}),'accent');
  }

  private connectedButton(id:number) {
    const b=button('Connected…',()=>{
      this.networkImport.choose(id);
      this.mode='Connected import';
      this.render();
    });
    b.disabled=this.pending;
    return b;
  }

  private browse() {
    if (!this.library) {
      this.notice.textContent='Reading the local map tree…';
      if (!this.pending) {
        this.pending=true;
        this.game.network.send({type:'library'});
      }
      return;
    }
    const query = this.search.value.trim().toLowerCase();
    const matches = this.library.filter(([id,name])=>(id+' '+name).toLowerCase().includes(query));
    const total = Math.max(1,Math.ceil(matches.length/8));
    this.page=Math.min(this.page,total-1);
    const controls = el('div','','bar');
    const prev = button('←',()=>{this.page--;this.browse();});
    const next = button('→',()=>{this.page++;this.browse();});
    prev.disabled=!this.page;
    next.disabled=this.page>=total-1;
    controls.append(this.search,el('small',matches.length+(matches.length===1?' map':' maps')),prev,el('span',(this.page+1)+' / '+total),next);
    const focused = document.activeElement===this.search;
    const grid = el('div','','cards');
    const missing:number[]=[];
    for (const [id,name] of matches.slice(this.page*8,this.page*8+8)) {
      const node = this.world.nodes.find(n=>n.id==='lmu_'+id);
      const removed=this.world.removed?.find(m=>m.id==='lmu_'+id);
      const preview = this.cache.get(id);
      const url = node?.image ?? removed?.image ?? (preview?.image ? 'data:image/webp;base64,'+preview.image : '');
      if (!node && !removed && !preview) missing.push(id);
      const card = el('article');
      const add = button('Import',()=>{
        if (this.pending) return;
        this.pending=true;
        this.game.network.send({type:'import_map',id});
        this.browse();
      },'accent import');
      card.append(url ? picture(url) : el('div',preview?.error ?? 'Rendering…','placeholder'),
        el('strong','#'+id+'  '+name),node ? el('small','✓ Imported') : removed ? this.restoreButton(removed.id) : add);
      card.append(this.connectedButton(id));
      const note = node?.importNote || preview?.warning;
      if (note) card.append(el('small',note));
      grid.append(card);
    }
    if (!this.pending && missing.length) {
      this.pending=true;
      this.game.network.send({type:'previews',ids:missing});
    }
    grid.querySelectorAll<HTMLButtonElement>('.import').forEach(b=>b.disabled=this.pending);
    this.view.replaceChildren(controls,grid);
    if (focused) this.search.focus();
    this.notice.textContent=this.pending?'Processing local maps…':'Import a room to visit it and unlock its chipset.';
  }

  private draft(link:Transfer) {
    this.transfer=link;
    this.origin=[link.x,link.y];
    this.arrival=[link.tx,link.ty];
    this.to='lmu_'+link.target;
    this.render();
  }

  private select(id:string) {
    this.transfer=undefined;
    this.from=id;
    if (this.to===id) this.to='';
    this.origin=this.arrival=undefined;
    this.render();
  }
  private edit(edit:WorldEdit) {
    this.game.network.send({type:'world_edit',revision:this.world.revision,edit});
  }

  private graph() {
    const nodes = this.world.nodes;
    const source = nodes.find(n=>n.id===this.from) ?? nodes[0];
    if (!source) return;
    const target = nodes.find(n=>n.id===this.to) ?? nodes.find(n=>n.id!==source.id && n.id.startsWith('lmu_')) ?? nodes[0];
    this.to=target.id;
    const editor=el('div','','graph-editor');
    this.view.append(this.graphView.render(nodes,source.id,id=>this.select(id)),editor);
    const bar = el('div','','bar');
    const field = (value:number,max:number)=>{
      const input=el('input');
      input.type='number'; input.min='0'; input.max=String(max); input.value=String(value);
      return input;
    };
    const depth=field(source.depth,999), oddity=field(source.oddity,100);
    bar.append(el('strong',source.name),'Depth',depth,'Absurdity',oddity,
      button('Save',()=>this.edit({kind:'level',from:source.id,depth:depth.valueAsNumber,oddity:oddity.valueAsNumber})),
      button('Generate branches',()=>{
        if (confirm('Build two-way routes from '+source.name+' to all imported rooms? This replaces generated routes and recalculates child levels. Hand-placed links stay.'))
          this.edit({kind:'branch',from:source.id});
      }));
    const destination = el('select');
    destination.setAttribute('aria-label','Destination');
    for (const n of nodes) destination.add(new Option(n.name,n.id));
    destination.value=target.id;
    destination.onchange=()=>{this.to=destination.value;this.arrival=undefined;this.render();};
    const pair = el('div','','pair');
    const left=el('article'),right=el('article');
    const status=el('span');
    const link=button('Connect →',()=>{
      if (!this.origin) return;
      const [x,y]=this.origin,[tx,ty]=this.arrival ?? [target.spawnX,target.spawnY];
      this.edit({kind:'link',from:source.id,to:target.id,x,y,tx,ty});
    },'accent');
    const update=()=>{
      const occupied=this.origin && source.doors.some(d=>d.gridX===this.origin?.[0] && d.gridY===this.origin?.[1]);
      link.disabled=!this.origin || !!occupied;
      status.textContent=(this.origin?.join(', ') ?? 'Select a door tile')+'  →  '+(this.arrival?.join(', ') ?? 'spawn')+
        (occupied?' · Exit occupied. Pick another cell.':'');
    };
    update();
    left.append(el('strong','Exit  ·  '+source.name),this.picker(source,this.origin,p=>{this.origin=p;update();}));
    right.append(destination,this.picker(target,this.arrival ?? [target.spawnX,target.spawnY],p=>{this.arrival=p;update();}));
    pair.append(left,right);
    const actions=el('div','','bar');
    actions.append(link,status);
    if (source.id.startsWith('lmu_')) bar.append(this.connectedButton(Number(source.id.slice(4))));
    editor.append(bar);
    if (this.transfer) {
      const hint=el('div','','draft-tip');
      hint.append('Event '+this.transfer.id+' · Draft only. Connect creates a shared walk-on door without RPG Maker conditions. ',
        button('Clear draft',()=>this.select(source.id)));
      editor.append(hint);
    }
    editor.append(musicEditor(source,nodes,this.game.audio,cue=>this.edit({kind:'music',from:source.id,cue})));
    editor.append(pair,actions);
    if (source.transfers?.length) editor.append(transferPanel(source,nodes,{
      pending:this.pending,
      removed:new Set(this.world.removed?.map(m=>m.id)),
      restore:from=>this.edit({kind:'restore_map',from}),
      jump:id=>this.select(id),
      draft:link=>this.draft(link),
      load:link=>{
        if (this.pending) return;
        this.pending=true;
        this.importing={source:source.id,link};
        this.game.network.send({type:'import_map',id:link.target});
        this.render();
      }
    }));
    editor.append(el('strong','Shared exits · '+source.doors.length));
    for (const door of source.doors) {
      const line=el('div','','route');
      const dest=nodes.find(n=>n.id===door.targetRoomId);
      line.append((door.interact?'Z · ':'')+door.gridX+', '+door.gridY+'  →  '+(dest?.name ?? door.targetRoomId)+'  ·  '+
        (door.landings ? Object.entries(door.landings).map(([dir,point])=>dir+' '+point.join(',')).join(' / ')
          : door.targetGridX+', '+door.targetGridY));
      if (/^(branch|custom|transfer)_/.test(door.id))
        line.append(button('Remove',()=>this.edit({kind:'remove',from:source.id,door:door.id})));
      editor.append(line);
    }
    this.notice.textContent=this.importing ? 'Importing destination #'+this.importing.link.target+'…' :
      'Drag to pan · Wheel to zoom · Dashed links are recorded only · Gold marks active doors';
  }

  private picker(node:WorldNode,point:number[]|undefined,pick:(p:number[])=>void) {
    const panel=el('div');
    const frame=el('div','','picker-frame');
    const box=el('div','','picker');
    let focus=point ?? [node.spawnX,node.spawnY];
    const zoom=button('Zoom to tile grid',()=>{
      const enlarged=box.classList.toggle('zoomed');
      zoom.textContent=enlarged?'Fit map':'Zoom to tile grid';
      box.style.width=enlarged ? node.width*24+'px' : '';
      if (enlarged) {
        frame.scrollLeft=(focus[0]+0.5)*24-frame.clientWidth/2;
        frame.scrollTop=(focus[1]+0.5)*24-frame.clientHeight/2;
      }
    });
    draggable(frame,()=>{
      const x=frame.scrollLeft,y=frame.scrollTop;
      return (dx,dy)=>{frame.scrollLeft=x-dx;frame.scrollTop=y-dy;};
    });
    frame.append(box);
    panel.append(zoom,frame);
    const img=picture(node.image!);
    const mark=el('i');
    function place(icon:HTMLElement,x:number,y:number) {
      icon.style.cssText='left:'+x/node.width*100+'%;top:'+y/node.height*100+'%;width:'+100/node.width+'%;height:'+100/node.height+'%';
    }
    box.append(img);
    for (const event of node.transfers ?? []) {
      if (event.x>=node.width || event.y>=node.height) continue;
      const marker=el('i','','event-point');
      place(marker,event.x,event.y);
      marker.title='Event '+event.id+' → Map '+event.target;
      box.append(marker);
    }
    for (const door of node.doors) {
      const d=el('i','','gate');
      place(d,door.gridX,door.gridY);
      d.style.width=door.width/node.width*100+'%';
      d.style.height=door.height/node.height*100+'%';
      box.append(d);
    }
    if (point && point[0]<node.width && point[1]<node.height) {place(mark,point[0],point[1]);box.append(mark);}
    box.onclick=e=>{
      const r=img.getBoundingClientRect();
      const x=Math.floor((e.clientX-r.left)*node.width/r.width),y=Math.floor((e.clientY-r.top)*node.height/r.height);
      focus=[x,y];
      place(mark,x,y);box.append(mark);pick(focus);
    };
    return panel;
  }

}
