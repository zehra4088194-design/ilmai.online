import { Suspense } from 'react';
import { EmailCodeLogin } from '@/components/EmailCodeLogin';
export const metadata={title:'Sign in with email code',robots:{index:false}};
export default function Page(){return <Suspense><EmailCodeLogin/></Suspense>;}
