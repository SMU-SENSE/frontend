import { speakKorean, stopKorean, type BackendVoiceType } from './koreanSpeech';

export interface VoiceSettings {
  voiceType?: string;
  speechRate?: number;
  speechVolume?: number;
}

export interface TtsOptions {
  rate?: number;
  voiceType?: string;
  volume?: number;
}

const defaults = { voiceType: 'CHILD_MALE' as BackendVoiceType, speechRate: 1, speechVolume: 1 };
let profile = defaults;
let previous = '';
let previousOptions: TtsOptions | undefined;
const initial = { speaking: false, canReplay: false, failed: false };
let state = initial;
const listeners = new Set<() => void>();

function publish(speaking: boolean, failed = false) {
  state = { speaking, canReplay: Boolean(previous), failed };
  listeners.forEach(listener => listener());
}

function asVoice(value?: string): BackendVoiceType {
  switch (value) {
    case 'GIRL': case 'CHILD_FEMALE': return 'CHILD_FEMALE';
    case 'ADULT_MALE': case 'ADULT_FEMALE': return value;
    default: return 'CHILD_MALE';
  }
}

export const tts = {
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  },
  snapshot: () => state,
  lastText: () => previous,
  serverSnapshot: () => initial,

  configure(settings: VoiceSettings) {
    profile = {
      voiceType: asVoice(settings.voiceType),
      speechRate: settings.speechRate ?? defaults.speechRate,
      speechVolume: settings.speechVolume ?? defaults.speechVolume,
    };
  },

  // A queued utterance can still be interrupted, cancelled, or fail to start.
  // Do not retain the completion callback in the replay buffer.
  speak(text: string, options?: TtsOptions, onSpoken?: () => void): boolean {
    if (!text.trim()) return false;
    previous = text.trim();
    previousOptions = options;
    publish(true);
    const ok = speakKorean(previous,
      options?.voiceType ? asVoice(options.voiceType) : profile.voiceType,
      options?.rate ?? profile.speechRate, options?.volume ?? profile.speechVolume,
      success => {
        publish(false, !success);
        if (success) onSpoken?.();
      });
    if (!ok) {
      stopKorean();
      publish(false, true);
    }
    return ok;
  },

  stop() {
    stopKorean();
    publish(false);
  },

  replay() {
    if (previous) tts.speak(previous, previousOptions);
  },

  forget() {
    previous = '';
    previousOptions = undefined;
    tts.stop();
  },

  reset() {
    profile = defaults;
    tts.forget();
  },
};
