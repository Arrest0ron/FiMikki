// Import-time evaluation only. Never run game scripts or share mutable state
// between events, directions or players. undefined means "cannot establish".
const facing = ['up','right','down','left'];

function compare(left,right,op) {
  if (Number.isNaN(left) || Number.isNaN(right)) return undefined;
  return [left===right,left>=right,left<=right,left>right,left<right,left!==right][op];
}

export function pageMatches({flags=0,threshold=0,operator=1}) {
  // Both required switches default to OFF. RPG Maker 2000 uses >= for pages.
  if (flags & 3) return false;
  if (flags & 4) {
    const result=compare(0,threshold,operator);
    if (result!==true) return result;
  }
  if (flags & ~7) return undefined; // inventory, party, timers
  return true;
}

function branch(args,direction,switches,variables,context) {
  const [type,id,mode,value,op]=args;
  if (type===0 && Number.isNaN(switches.get(id))) return undefined;
  if (type===0 && (mode===0 || mode===1)) return (switches.get(id) ?? false)===(mode===0);
  if (type===1 && args.length>=5 && (mode===0 || mode===1))
    return compare(variables.get(id) ?? 0,mode===0 ? value : variables.get(value) ?? 0,op);
  if (type===5 && mode===0 && !op && context.party?.has(id)) return true;
  if (type===8 && context.trigger!==undefined) return context.trigger===0;
  if (type===6 && id===10001 && mode>=0 && mode<4) return direction===undefined ? undefined : direction===mode;
  return undefined;
}

// Only skip commands known not to change control flow or tested state.
const passive=new Set([10,10110,10120,20110,10310,10320,10420,10440,10450,10610,10630,10680,10690,11010,11020,11030,11040,11050,11060,
  11070,11110,11120,11130,11210,11310,11320,11340,11350,11410,11510,11520,11530,11540,11550,
  11610,11710,11720,11750,11960,12110,12410,22410]);

// null in the active stack means either branch may run. Poison writes
// in both arms, but keep tracing if neither arm changes control flow.
export function trace(commands,direction,context) {
  const switches=new Map(), variables=new Map();
  let budget=20000;
  function run(list,depth) {
    if (!list || depth>16) return undefined;
    const active=[true];
    for (let pc=0;pc<list.length;pc++) {
      if (--budget<0) return undefined;
      const {code,indent,args=[],link}=list[pc];
      const executing=active[indent];
      if (executing===undefined) return undefined;
      if (code===12210) { active[indent+1]=executing; continue; }
      if (code===22210) {
        active.length=indent+1;
        if (executing===false) continue;
        if (executing===null) return undefined;
        // Repeat only within the instruction budget. BreakLoop skips this end.
        let start=pc-1;
        while (start>=0 && list[start].indent>indent) start--;
        if (start<0 || list[start].code!==12210 || list[start].indent!==indent) return undefined;
        pc=start-1;
        continue;
      }
      if (code===22011) { active.length=indent+1; continue; }
      if (code===22010) {
        const prev=active[indent+1];
        if (prev===undefined) return undefined;
        active[indent+1]=executing===false ? false : prev===null ? null : !prev;
        continue;
      }
      if (code===12010) {
        active[indent+1]=executing===true ? branch(args,direction,switches,variables,context) ?? null : executing;
        continue;
      }
      if (executing===false) continue;
      if (context.onMusic && [11510,11520,11530,11540].includes(code))
        context.onMusic(executing ? list[pc] : null);
      if (passive.has(code)) continue;
      if (code===11330) {
        if (args[0]===10001 && executing===true) {
          // A route that only toggles transparency or phasing preserves facing.
          for (const move of args.slice(4)) {
            if (move>=12 && move<=15) direction=move-12;
            else if (![26,27,36,37].includes(move)) direction=undefined;
          }
        } else if (args[0]===10001) direction=undefined;
        continue;
      }
      if (code===10210 || code===10220) {
        const [mode,start,end,operation,operand,source]=args;
        const first=mode===2 ? variables.get(start) : start;
        const last=mode===1 ? end : first;
        if (![0,1,2].includes(mode) || !(first>0 && last>=first && last-first<10000)) return undefined;
        const value=operand===0 ? source : operand===1 ? variables.get(source) ?? 0 : NaN;
        for (let id=first;id<=last;id++) {
          if (--budget<0) return undefined;
          if (code===10210) {
            if (![0,1,2].includes(operation)) return undefined;
            const old=switches.get(id);
            switches.set(id,executing===null || operation===2 && Number.isNaN(old) ? NaN :
              operation===2 ? !old : operation===0);
          } else {
            const old=variables.get(id) ?? 0;
            const next=[value,old+value,old-value,old*value,Math.trunc(old/value),old%value][operation];
            variables.set(id,executing && Number.isSafeInteger(next) && Math.abs(next)<=999999 ? next : NaN);
          }
        }
        continue;
      }
      if (executing===null) return undefined;
      if (code===12310) return null;
      if (code===12120) {
        const label=list.findIndex(c=>c.code===12110 && c.args[0]===args[0] && c.indent===0);
        if (label<=pc) return undefined;
        pc=label;
        active.length=1;
        continue;
      }
      if (code===12330) {
        const [kind,id,page]=args;
        const called=kind===0 ? context.common?.get(id) :
          kind===1 ? context.local?.get(id)?.[page-1]?.commands : undefined;
        const result=run(called,depth+1);
        if (result!==null) return result;
        continue;
      }
      if (code===10810 || code===10830) {
        const [target,tx,ty]=code===10830 ? args.slice(0,3).map(i=>variables.get(i)) : args;
        const dest=link ?? {target,tx,ty};
        if (code===10830 && (![target,tx,ty].every(Number.isInteger) || target<1)) return undefined;
        // Follow the script through an eventless handoff map.
        if (context.empty?.(dest.target) && (context.staging?.has(dest.target) ||
            list.slice(pc+1).some(c=>[10810,10830].includes(c.code)))) continue;
        if (context.onTransfer && context.onTransfer(dest)) continue;
        return depth || !link ? context.resolve?.(dest) : link;
      }
      if (code===12220) {
        const end=list.findIndex((c,i)=>i>pc && c.code===22210 && c.indent<indent);
        if (end<0) return undefined;
        active.length=list[end].indent+1;
        pc=end;
        continue;
      }
      if (code===10820 && args.length>=3) {
        for (const id of args.slice(0,3)) variables.set(id,NaN);
        continue;
      }
      return undefined;
    }
    return null;
  }
  return run(commands,0);
}

export function evaluateDefaults(pages,context={}) {
  const links=pages.flatMap(page=>page.commands.map(cmd=>cmd.link).filter(Boolean));

  for (const link of links) {
    link.evaluation='inactive';
    delete link.directions;
  }
  for (let i=pages.length-1;i>=0;i--) {
    const page=pages[i];
    const match=pageMatches(page);
    if (match===false) continue;
    if (match===undefined) {
      for (const link of links) link.evaluation='unknown';
      return;
    }
    const selected=facing.map((_,d)=>trace(page.commands,d,{...context,trigger:page.trigger,resolve:dest=>context.resolve?.(dest,page)}));
    if (selected.includes(undefined)) {
      for (const cmd of page.commands) if (cmd.link) cmd.link.evaluation='unknown';
    }
    for (const link of new Set(selected.filter(Boolean))) {
      link.evaluation='default';
      const allowed=facing.filter((_,d)=>selected[d]===link);
      if (allowed.length<4) link.directions=allowed;
    }
    return;
  }
}
