import { SHEETS, BASE_MAPS, MAP_CELL, ROOMS, SOURCES, type ArtLayer } from '@fimikki/shared';
import './tiles.css';

export class TilePalette {
  readonly panel = document.createElement('aside');
  layer: ArtLayer = 'ground';
  selected: string | null = BASE_MAPS.main_room[10][6];
  private source = 'main_room';
  private list = document.createElement('div');
  private status = document.createElement('div');
  private tabs = document.createElement('div');
  private tools = document.createElement('div');

  private opacity = 1;
  private events = true;
  private visibility = document.createElement('div');

  constructor(close: () => void, private onVisibility:(opacity:number,events:boolean)=>void) {
    this.panel.id = 'tile-palette';
    this.panel.hidden = true;
    const heading = document.createElement('header');
    heading.append('Tile studio', this.button('Close', close));
    this.tabs.className = 'tabs';
    this.tools.className = 'tools';
    this.list.className = 'swatches';
    this.status.className = 'selection';
    const help = document.createElement('footer');
    help.innerText = 'Drag to paint · Right-click samples\nM  Collision    T  Close';
    this.visibility.className='visibility';
    this.visibility.setAttribute('role','group');
    this.visibility.setAttribute('aria-label','Local foreground visibility');
    this.drawVisibility();
    this.panel.append(heading, this.tools, this.visibility, this.tabs, this.list, this.status, help);
    document.body.appendChild(this.panel);
    this.refresh();
  }

  applyView(editing:boolean) {
    this.onVisibility(editing ? this.opacity : 1, !editing || this.events);
  }

  private drawVisibility() {
    const title=document.createElement('span');
    title.textContent='Foreground view';
    this.visibility.replaceChildren(title,...[1,0.35,0].map((value,i)=>
      this.button(['Show','Fade','Hide'][i],()=>{
        this.opacity=value;
        this.applyView(true);
        this.drawVisibility();
      },this.opacity===value)),
      this.button(this.events?'Events on':'Events off',()=>{
        this.events=!this.events;
        this.applyView(true);
        this.drawVisibility();
      },this.events));
  }

  private button(label: string, run: () => void, active = false) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.setAttribute('aria-pressed', String(active));
    button.onclick = () => { button.blur(); run(); };
    return button;
  }

  pick(tile: string | null) {
    this.selected = tile;
    if (tile && !this.ids().includes(tile)) this.source = SOURCES[tile][0];
    this.refresh();
    this.list.querySelector('[aria-pressed=true]')?.scrollIntoView({ block: 'nearest' });
  }

  private ids() {
    const sheet = SHEETS[this.source];
    return sheet ? sheet.cells.map(n=>sheet.id+'_'+n) : [...new Set(BASE_MAPS[this.source].flat())];
  }

  refresh() {
    this.tools.replaceChildren(...(['ground', 'foreground'] as const).map(layer =>
      this.button(layer === 'ground' ? 'Ground' : 'Foreground', () => {
        this.layer = layer;
        this.refresh();
      }, this.layer === layer)));
    this.tabs.replaceChildren(...Object.keys(BASE_MAPS).map(id =>
      this.button(ROOMS[id].name, () => {
        this.source = id;
        this.list.scrollTop = 0;
        this.refresh();
      }, this.source === id)));
    const menu = document.createElement('select');
    menu.setAttribute('aria-label','Imported chipset');
    menu.style.cssText = 'max-width:100%;width:100%;background:#302e40;color:white;border:0;padding:6px';
    menu.add(new Option('Imported chipsets…',''));
    for (const sheet of Object.values(SHEETS)) menu.add(new Option(sheet.name,sheet.id));
    menu.value = SHEETS[this.source] ? this.source : '';
    menu.onchange = () => {
      if (!menu.value) return;
      this.source = menu.value;
      this.list.scrollTop = 0;
      this.refresh();
    };
    if (menu.length>1) {
      this.tabs.style.flexWrap = 'wrap';
      this.tabs.append(menu);
    }
    const ids = this.ids();
    const swatches = ids.map((id, i) => {
      const [source, x, y] = SOURCES[id];
      const room = ROOMS[source] ?? {...SHEETS[source],width:30,height:16};
      const button = this.button('', () => this.pick(id), this.selected === id);
      button.title = room.name + ' · ' + x + ', ' + y;
      button.setAttribute('aria-label', 'Tile ' + (i + 1) + ' from ' + button.title);
      const sample = document.createElement('span');
      const size = MAP_CELL * 2;
      sample.style.backgroundImage = 'url(' + room.image + ')';
      sample.style.backgroundSize = room.width * size + 'px ' + room.height * size + 'px';
      sample.style.backgroundPosition = -x * size + 'px ' + -y * size + 'px';
      button.appendChild(sample);
      return button;
    });
    this.list.replaceChildren(...swatches);
    const label = this.layer === 'ground' ? 'Restore original' : 'Erase foreground';
    this.status.replaceChildren(this.button(label, () => this.pick(null), this.selected === null));
  }
}
