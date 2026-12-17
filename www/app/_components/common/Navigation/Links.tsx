import Link from 'next/link';

export function Links({ className: cn }: { className?: string }) {
  const className = `whitespace-nowrap text-[16px] leading-[20px] px-4 py-2 ${
    cn ? cn : ''
  }`;
  return (
    <>
      <Link href="/auth" className={className}>
        Auth
      </Link>

      <a href="/docs" className={className}>
        Docs
      </a>
      <Link className={className} href="/pricing">
        Pricing
      </Link>
      <a className={className} href="/docs/getting-started/getting-started">
        Quickstarts
      </a>
      <Link className={className} href="/blog">
        Blog
      </Link>
      <Link className={className} href="/community">
        Community
      </Link>
      <Link href="/about-us" className={className}>
        About
      </Link>
    </>
  );
}
