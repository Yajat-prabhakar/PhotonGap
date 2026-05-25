import type { Metadata } from 'next'
import '../globals.css'

export const metadata: Metadata = {
  title: 'PhotonGap',
  description: 'Optical air-gap data transfer via screen-to-camera spatial encoding',
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  )
}
