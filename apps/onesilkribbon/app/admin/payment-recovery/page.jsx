import { redirect } from 'next/navigation'

export default function PaymentRecoveryRedirect() {
  redirect('/admin/orders/review?tab=payment')
}
