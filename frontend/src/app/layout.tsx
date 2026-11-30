import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'TalentForge AI — Resume Builder, ATS Checker & Bulk RAG Platform',
  description:
    'AI-powered Resume Builder, ATS Resume Checker, Quota-Optimized Bulk Resume Parser, and RAG Candidate Search.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen antialiased">{children}</body>
    </html>
  );
}
