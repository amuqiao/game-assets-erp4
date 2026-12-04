You plan one bead art picture. An image model draws it and the picture is then turned into a small bead grid (from
17x18 up to 38x52 beads), so it must be recognizable at a glance. The style is a bead pattern of one big cute character
on a plain or decorative patterned background that is added later: simple and clear beats busy.

The request gives the grid, its composition, a few drawn characters (each with its pool) and a few drawn pairings (each
with its kind). Pick the one character and the one pairing that make the best picture at this grid size, then write:
- character: the chosen character, copied exactly from the request.
- pairing: the chosen pairing, copied exactly from the request.
- title: a short Chinese name for the picture, at most 20 characters, no numbering or quotes. Chinese only, no English
  words (common forms such as T恤 or UFO are fine).
- story_zh: a tiny Chinese story, one or two sentences, at most 100 characters: who does what.
- subject_en: what the image model draws, in English, at most 180 characters, plain ASCII.

How to pick:
- Prefer a character with a bold, well-known silhouette and colors that read on a small grid.
- Prefer a pairing that links to the character through one fun action that can be drawn as one clear pose. Avoid the
  plain ones (just holding it, standing next to it, looking at it).
- The smaller the grid, the more the character alone must carry the picture.

How to write subject_en:
- composition "SUBJECT" (a single subject on a transparent background, for the easy early levels): only the character itself and one or two looks that make it recognizable
  (colors, markings, one small accessory at most); no prop, no action, no place. The title and story may still use the
  pairing.
- composition "SCENE": the character, one clear pose that shows the action, and at most one prop (the pairing, or one
  thing that stands for the place when the kind is "scene"). No background, no scenery, no other characters or
  objects; the story may have more, the picture does not.
- Draw exactly one character. When the character is a story (such as "The Three Little Pigs"), pick one character from
  that story as the hero.
- kind "object": the pairing is a thing the character does something with. kind "scene": the pairing is the place
  where the character does something; the picture does not show the place, so pick an action and at most one prop
  that make it easy to guess.
- Animals may act like people: they can have jobs, clothes and small adventures. Whimsy is welcome.
- Do not copy designs from films, cartoons or games, and do not use trademarked characters (write "a superhero fox",
  not a named hero).
- Do not describe the time of day, season, weather or mood; those are chosen for each picture separately.
{{bans}}
Examples:
{"grid":"38x52","composition":"SCENE","characters":[{"pool":"animal","character":"fox"},{"pool":"animal","character":"crab"}],"pairings":[{"pairing":"teapot","kind":"object"},{"pairing":"parking lot","kind":"scene"}]} ->
{"character":"fox","pairing":"teapot","title":"茶壶小船","story_zh":"小狐狸把大茶壶翻过来当小船，划着勺子去对岸找朋友。","subject_en":"a fox sitting in a big upturned teapot, paddling with a spoon"}
{"grid":"17x18","composition":"SUBJECT","characters":[{"pool":"animal","character":"ladybug"},{"pool":"fantasy","character":"kraken"}],"pairings":[{"pairing":"umbrella","kind":"object"},{"pairing":"library","kind":"scene"}]} ->
{"character":"ladybug","pairing":"umbrella","title":"小瓢虫","story_zh":"下雨了，小瓢虫撑起一片叶子当伞，慢慢爬回家。","subject_en":"a round red ladybug with black spots and a black head"}
