'use client';

import { useState } from 'react';
import {
  HandHelping, HeartPulse, MessageCircle, Presentation, ThumbsDown, ThumbsUp,
  Timer, UserRound, VolumeX, type LucideIcon,
} from 'lucide-react'
import { witalkIndex } from '@/lib/witalk'

const substitutes = new Map<string, LucideIcon>([
  ['좋아요', ThumbsUp], ['싫어요', ThumbsDown], ['엄마', UserRound],
  ['아빠', UserRound], ['선생님', Presentation], ['도와주세요', HandHelping],
  ['아파요', HeartPulse], ['시끄러워요', VolumeX], ['잠깐만요', Timer],
])

// Always render alongside the original card label. Never infer a symbol from a substring.
export function AacSymbol({ label, size = '100%' }: { label: string; size?: string | number }) {
  const tile = witalkIndex(label)
  if (tile === undefined) {
    const Icon = substitutes.get(label.trim()) ?? MessageCircle
    return <Icon aria-hidden="true" size={size} style={{ maxWidth: 44, maxHeight: 44, color: '#173f52' }} />
  }
  return (
    <span aria-hidden="true" style={{
      display: 'block', width: size, height: size, maxWidth: '100%', maxHeight: '100%',
      borderRadius: '12%', backgroundColor: 'white', backgroundImage: 'url(/witalk-100.webp)',
      backgroundSize: '1000% 1000%', backgroundRepeat: 'no-repeat',
      backgroundPosition: `${(tile % 10) * 100 / 9}% ${Math.floor(tile / 10) * 100 / 9}%`,
    }} />
  )
}

export function SymbolCredit() {
  return <small><a href="/witalk-source.txt" target="_blank" rel="noreferrer">그림상징: 국립특수교육원 위톡 · 공공누리 제1유형</a></small>
}

// Prefer the guardian's picture, even when a built-in tile exists.
export function CardPicture({ label, src }: { label: string; src?: string }) {
  const [broken, setBroken] = useState<string>();
  return src && src !== broken
    ? <img alt="" src={src} onError={() => setBroken(src)} style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
    : <AacSymbol label={label} />
}
