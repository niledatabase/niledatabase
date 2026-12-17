'use client';

import { useState } from 'react';
import { SignUpForm } from '@niledatabase/react';
import Link from 'next/link';
import { Button } from './ui/button';

export default function SignUp() {
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="flex flex-col gap-5 space-y-8">
      {error && (
        <div className="rounded-lg bg-destructive p-4 text-white">{error}</div>
      )}
      <SignUpForm
        callbackUrl="/tenants"
        onError={(e) => {
          setError('an error has occurred.');
        }}
      />
      <div className="text-sm">
        Already a user?{' '}
        <Link href="/" className="hover:underline">
          <Button variant="link" className="pl-0">
            Log in here
          </Button>
        </Link>
      </div>
    </div>
  );
}
