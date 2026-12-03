import { createRoomsClient } from 'backyard-connect/rooms';
import { managed } from './managed.js';

export const app = () => managed(createRoomsClient());
