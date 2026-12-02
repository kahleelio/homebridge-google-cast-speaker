import type { API } from 'homebridge';
import { CastSpeakerPlatform } from './platform.js';

export default (api: API): void => {
  api.registerPlatform('GoogleCastSpeaker', CastSpeakerPlatform);
};
