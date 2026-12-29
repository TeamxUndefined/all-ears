// Test inputs always come from the generated story index, not today's story names.
import { readFileSync } from 'node:fs';
const index = JSON.parse(readFileSync(new URL('../public/stories/index.json', import.meta.url), 'utf8'));
export const firstStory = index.order[0];
export const storyData = (name) => JSON.parse(readFileSync(new URL(`../public/stories/${name}/text.json`, import.meta.url), 'utf8'));
export const preparedWish = index.stories[firstStory].wishes[0][1];
export const storyIds = index.order;
