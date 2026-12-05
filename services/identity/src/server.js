import { listenLocally } from '@ticketera/contracts/liveness';
import { createApp } from './app.js';

listenLocally(createApp(), 3001);
