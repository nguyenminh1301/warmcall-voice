/** Shared Tailwind class strings for the public site, so the pills and glass cards stay identical everywhere. */
const pill = 'inline-flex items-center gap-2 min-h-11 px-[22px] rounded-full border-0 font-[inherit] text-[14px] font-medium cursor-pointer no-underline';

export const pillDark = `${pill} bg-ink text-white hover:text-white`;
export const pillLight = `${pill} bg-white text-ink px-5 hover:text-ink`;
export const pillGlass = `${pill} bg-white/16 backdrop-blur-md text-white px-5 hover:text-white`;
export const glass = 'bg-[rgb(31_25_21/0.42)] backdrop-blur-[14px] border border-white/14 text-white';
export const sectionInner = 'max-w-[1240px] mx-auto px-8 box-border';
export const h2 = 'm-0 text-[44px] leading-[1.08] font-normal tracking-[-0.01em]';
export const eyebrow = 'm-0 text-[12px] text-muted';
