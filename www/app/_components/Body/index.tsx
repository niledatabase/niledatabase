import localFont from 'next/font/local';
import { Inter } from 'next/font/google';
import GTag from '@/app/_components/Body/GTag';

export type Background = null | 'base' | 'community' | 'circular';
const aeonik = localFont({
  src: '../../../public/fonts/Aeonik-Regular.woff2',
  display: 'swap',
  variable: '--font-aeonik',
});
const aeonikMedium = localFont({
  src: '../../../public/fonts/Aeonik-Medium.woff2',
  display: 'swap',
  variable: '--font-aeonik-medium',
});
const variants = {
  base: 'bg-no-repeat bg-top lg:bg-[size:105%] bg-[size:200%] bg-base',
  community:
    'bg-no-repeat bg-top lg:bg-[size:105%] bg-[size:200%] bg-community',
  circular: '',
};

const inter = Inter({
  subsets: ['latin'],
  display: 'swap',
  variable: '--font-inter',
});
export default function Body({
  children,
  background,
}: {
  background: Background;
  children: string | JSX.Element | JSX.Element[];
}) {
  return (
    <body
      className={`${aeonikMedium.variable} ${aeonik.variable} ${
        inter.variable
      } ${background ? variants[background] : null}`}
    >
      <GTag />
      {background === 'circular' && (
        <div className="pointer-events-none absolute top-0 -z-10 h-[60%] w-full bg-circular opacity-[0.15]" />
      )}
      {children}
    </body>
  );
}
