import { redirect } from 'next/navigation';

// Checkout lives on ilmai.study. Pick a plan on the pricing page; its button goes to ilmai.study/checkout?plan=<id>.
export default function CheckoutPage() {
  redirect('/pricing');
}
