# FiMikki • A home anywhere in the dream

A design notebook for the long term. The examples below are proposals. See the README for playable features.

Imagine leaving home by the balcony and finding an abandoned station forty rooms later. Put down a bed and a television. When a friend arrives from a completely different direction the next day, your little station apartment is still there.

Keep the pace quiet. Walk, get lost, sit, sleep, rearrange things, discover a shortcut and come back together. No mandatory quests, combat, hunger, leveling or survival chores. The reward for exploring is finding somewhere worth staying.

## Routes that meet again

Treat each room as a place with a stable address. Mix hand-built landmarks, room templates and generated spaces. Give places more than one entrance. Include loops, rare doors, hidden paths, conditional shortcuts, one-way falls and familiar places seen from a different side.

- Balcony → rooftops → clouds → ocean → empty city
- Hallway → street → forest → school → empty city
- Basement → underground → subway → factory → empty city
- Underground → pool → hotel → aquarium → endless highway
- Empty city → endless highway → red desert or blue void

Make each exit recognizable from the other side. Show a hint before an irreversible crossing. Keep pinch as an unconditional return home.

## A loose scale for depth

| Depth | What changes | Places to try |
| --- | --- | --- |
| 0 | Everyday life | Apartment, balcony |
| 1–5 | Familiar places, slightly displaced | Streets, parks, schools, shops |
| 6–15 | Something is missing | Closed malls, flooded apartments |
| 16–30 | Objects change scale or purpose | Floating buildings, forests of televisions |
| 31–50 | Interiors grow impossible | Endless train stations, indoor oceans |
| 51–100 | Space becomes unreliable | Inverted cities, doors that lead inside themselves |
| 101–200 | The environment seems alive | Breathing walls, unfamiliar ecosystems |
| 201+ | Familiar rules dissolve | Fragments of earlier places, shifting geometry |

Vary palette, light, ambience, music distortion, furniture, NPC behavior, geometry, animation and event frequency independently. Give each trip a rhythm. A completely ordinary bedroom far below the strangest worlds might be the most memorable discovery.

## Art vocabulary

Collect reusable 16×16 tiles, props, animation strips and handmade room templates by theme.

| Theme | Materials |
| --- | --- |
| Residential | Apartments, balconies, stairs |
| Industrial | Pipes, factories, machinery |
| Nature | Trees, flowers, grass, rocks |
| Aquatic | Submerged buildings, water, aquariums |
| Urban | Roads, streetlights, vending machines |
| Hospital | Beds, curtains, equipment |
| School | Desks, blackboards, lockers |
| Limbo | Corridors, fluorescent lights, doors |
| Organic | Pulsing walls, eyes, strange plants |
| Abstract | Geometry, gradients, impossible objects |

Try two themes together. A school under water, an apartment inside a factory, a hospital full of flowers, or a city made of staircases. Preserve authored compositions for landmarks. Check paths from every arrival to every ordinary exit after generation.

## Build anywhere

Paint terrain and floors, construct walls, cut windows, install doors, lay paths and hang lights. Decorate ruins, place furniture and NPCs, and grow settlements together. Keep collision and transition zones independent of art. From back to front, draw terrain, flooring, decorations, walls, actors and furniture sorted by feet, foreground roofs, lighting and weather.

A house in an endless flower field could open into a living room with a bedroom, a kitchen and a basement. The basement door might lead to another world entirely. Interiors can be bigger than their exterior. Give every player-built interior a durable return address and a way home even if someone removes a door.

## Ways through

Walk past a map edge, open a wardrobe, sit on a particular bench, sleep in a certain bed, watch a TV for 30 seconds, fall into a hole or step through a mirror. Visit at midnight, follow a creature, stand together on two marked cells or catch a door that appears only occasionally. Rare discoveries should reward curiosity without blocking the main walk.

## Things only friends can do

- Explore together, leave handwritten notes and signs, exchange objects, build shared houses and make permanent settlement shortcuts.
- Occasionally show two players different versions of the same room while keeping physical interactions consistent.
- Let a mirror show a friend's location, a TV show another occupied room or a telephone ring in a distant world.
- Have an NPC repeat someone's earlier walk. Let a doorway remember who crossed it first.

## Finding home

Keep an automatic dream journal and a gradually revealed connection map. Add photographs, bookmarks and shareable addresses. Beds could mark secondary homes, with fast travel between settlements. Protect the original apartment and the pinch return.

## Persistence and scale

Generate only when someone crosses a threshold. Save the destination ID, seed, generator version, depth, theme, environment parameters and connections. Keep old generators available or freeze old layouts during migration. Save edits separately from the generated base. Pause NPC simulation and unload inactive worlds after flushing edits.

Possible SQLite tables include players, worlds, world_connections, world_tiles, world_furniture, world_npcs, world_transitions, player_discoveries, player_bookmarks, player_homes and world_notes. Keep the existing room JSON import/export path through any migration.

## Implementation order

1. Extract reusable tiles from existing PNGs and prove the reconstruction is exact.
2. Draw independent visual layers.
3. Paint tiles in a shared editor, preserving collision and furniture.
4. Create rooms dynamically and persist world data.
5. Generalize transitions and connections.
6. Generate rooms deterministically.
7. Increase theme variation and absurdity with depth.
8. Build houses with nested interiors.
9. Add the journal, map and bookmarks.
10. Add environmental effects, music changes and rare events.
11. Introduce multiplayer dream events and distant interactions.
