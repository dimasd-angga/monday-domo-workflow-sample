import { loadEnv } from '../config/env.js';
import { buildReport } from './build.js';

const env = loadEnv();
const { path } = await buildReport(`out/${env.MONDAY_MODE}`);
console.log(path);
