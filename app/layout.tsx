import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Fluid Simulation",
  description: "2D wave equation fluid simulation using WebGL",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body style={{ margin: 0, padding: 0, overflow: 'hidden', background: '#000' }}>
        {children}
      </body>
    </html>
  );
}
