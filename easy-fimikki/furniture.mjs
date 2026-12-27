import sharp from 'sharp';
import {sheetPixels} from '../tools/map-layers.mjs';

// Each crop becomes one native character, bottom aligned to a single tile.
const manor='autumnus_mansionchip',cottage='Kong_little_home_chipset',witch='drm_witchs_house';
const spa='Yeris_ChipSet_MassageRoom',apartment='Pixel-PottedPlantWorldwhimsicalapartments';
// Append only. Existing saved objects refer to these sheet and frame numbers.
const crops=[
 ['armchair','Velvet chair',400,176,16,32],
 ['stool','Writing chair',384,184,16,24],
 ['table','Tea table',288,198,30,26],
 ['tree','Indoor tree',396,56,24,56],
 ['plant','Potted fern',384,12,16,36],
 ['mirror','Gold mirror',248,70,30,36],
 ['floorlamp','Standing lamp',368,130,16,46],
 ['dresser','Chest of drawers',304,232,32,24],
 ['sofa','Chaise longue',384,115,48,29],
 ['wardrobe','Wardrobe',192,161,32,47],
 ['bookcase','Bookcase',272,208,16,48],
 ['seat','Writing stool',416,218,16,22],
 ['tv','Television',0,208,48,48,'ic_rooms_white'],
 ['cabinet','Tall cabinet',336,208,16,48,'genjitu beya'],
 ['bed','Single bed',304,134,30,42,'genjitu beya'],
 ['screen','Stereo',392,3,24,29,'genjitu beya'],
 ['shade','Amber lamp',416,98,16,26,manor],
 ['hearth','Fireplace',416,4,48,44,manor],
 ['portrait','Oil portrait',384,48,48,48,manor],
 ['settee','Velvet settee',432,48,48,32,manor],
 ['console','Hall table',384,104,32,24,manor],
 ['library','Glass bookcase',384,132,48,44,manor],
 ['vase','Stone vase',432,80,16,16,manor],
 ['coatstand','Coat stand',464,0,16,48,manor],
 ['clock','Grandfather clock',432,52,32,60,cottage],
 ['neon','Neon lamp',368,128,16,40,cottage],
 ['turquoise','Aqua chair',432,128,48,40,cottage],
 ['bistro','Bistro table',384,150,32,26,cottage],
 ['potion','Potion shelf',368,160,32,42,witch],
 ['grimoire','Open grimoire',408,96,32,32,witch],
 ['storm','Storm globe',192,184,16,40,'qxy_chi_hotel_00'],
 ['lantern','Paper lantern',400,48,16,44,witch],
 ['manorBed','Oak bed',448,160,32,48,manor],
 ['plumBed','Plum bed',304,135,28,42,'SR_another_bed'],
 ['lilacBed','Lilac bed',336,135,28,42,'SR_another_bed'],
 ['cot','Iron cot',308,128,44,35,'autumnus_hospital'],
 ['daybed','Spa daybed',292,147,82,29,spa],
 ['bench','Garden bench',432,182,48,27,apartment],
 ['couch','Cloud sofa',292,231,56,25,spa],
 ['roundTable','Round table',352,198,32,26,apartment],
 ['desk','Oak desk',304,193,64,31,manor],
 ['nightstand','Nightstand',304,160,32,24,witch],
 ['hutch','Oak hutch',432,128,48,32,manor],
 ['shelf','Spa shelves',425,17,30,40,spa],
 ['sunflower','Sunflower',419,58,58,87,'Pixel-PottedPlantWorldEntrance'],
 ['palm','Potted palm',352,225,24,31,spa],
 ['shrub','Garden shrub',312,140,36,49,'ic_garden'],
 ['flowers','Vase of flowers',320,186,16,22,cottage]
];
const groups={
 'Light sources':'floorlamp shade hearth neon storm lantern',
 Seating:'armchair stool sofa seat settee turquoise bench couch',
 Sleeping:'bed manorBed plumBed lilacBed cot daybed',
 'Tables & desks':'table console bistro roundTable desk nightstand',
 Storage:'dresser wardrobe bookcase cabinet library potion hutch shelf',
 'Plants & flowers':'tree plant sunflower palm shrub flowers',
 'Decor & electronics':'mirror tv screen portrait vase coatstand clock grimoire'
};
const categories=new Map(Object.entries(groups).flatMap(([group,kinds])=>kinds.split(' ').map(k=>[k,group])));
export const furniture=Object.fromEntries(crops.map(([kind,label],i)=>{
 const category=categories.get(kind);
 if(!category)throw Error('Missing furniture category for '+kind);
 return [kind,{label,category,sprite:'ef_furniture_'+Math.floor(i/8),index:i%8}];
}));
export async function makeFurniture(paths,cache){
 const files=new Map(),sources=new Map();
 for(let i=0;i<crops.length;i++){
   const [kind,,left,top,width,height,name='fancyrooms']=crops[i];
   if(!sources.has(name))sources.set(name,await sheetPixels(paths.get('ChipSet/'+name+'.png')));
   const {data,info}=sources.get(name);
   const ratio=Math.min(24/width,32/height,1),w=kind==='floorlamp'?16:Math.round(width*ratio),h=Math.round(height*ratio);
   // The canopy overhangs a neighboring plant at the lower left of the sheet.
   const pixels=kind==='tree'?Buffer.from(data):data;
   if(kind==='tree')for(let y=96;y<112;y++)for(let x=396;x<400;x++)pixels[(y*info.width+x)*4+3]=0;
   const crop=await sharp(pixels,{raw:info}).extract({left,top,width,height}).resize(w,h,{kernel:'nearest'}).png().toBuffer();
   const frame=await sharp({create:{width:24,height:32,channels:4,background:'#00000000'}})
     .composite([{input:crop,left:Math.floor((24-w)/2),top:32-h}]).png().toBuffer();
   files.set('furniture/'+kind+'.png',frame);
 }
 for(let start=0;start<crops.length;start+=8){
   const layers=[];
   for(let j=0;j<8&&start+j<crops.length;j++){
     const frame=files.get('furniture/'+crops[start+j][0]+'.png');
     const mirror=await sharp(frame).flop().png().toBuffer();
     for(let row=0;row<4;row++)for(let col=0;col<3;col++){
       layers.push({input:row===1?mirror:frame,left:(j%4*3+col)*24,top:(Math.floor(j/4)*4+row)*32});
     }
   }
   const name='ef_furniture_'+start/8;
   cache.charset[name]=name+'.png';
   files.set('CharSet/'+name+'.png',await sharp({create:{width:288,height:256,channels:4,background:'#00000000'}}).composite(layers).png().toBuffer());
 }
 return files;
}
