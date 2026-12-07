import { clsx, type ClassValue } from 'clsx';
import { extendTailwindMerge } from 'tailwind-merge';

// The design system's iOS text styles are font sizes. Without telling
// tailwind-merge, it reads `text-headline` as a colour and drops `text-tint`.
const twMerge = extendTailwindMerge({
  extend: {
    theme: {
      text: [
        'large-title',
        'title1',
        'title2',
        'title3',
        'headline',
        'body',
        'callout',
        'subhead',
        'footnote',
        'caption1',
        'caption2',
      ],
    },
  },
});

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
