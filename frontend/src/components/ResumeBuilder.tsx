'use client';

import React, { useEffect, useRef, useState } from 'react';
import {
  Download,
  FileDown,
  Loader2,
  Plus,
  Save,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { apiFetch, downloadBlob } from '@/lib/api';

interface WorkExp {
  company: string;
  role: string;
  location: string;
  startDate: string;
  endDate: string;
  current: boolean;
  bullets: string[];
}

interface EduItem {
  institution: string;
  degree: string;
  fieldOfStudy: string;
  graduationYear: string;
  gpa: string;
}

interface ProjItem {
  name: string;
  description: string;
  technologies: string[];
}

interface ResumeForm {
  id?: string;
  title: string;
  template: 'modern' | 'classic' | 'minimal' | 'executive';
  fullName: string;
  email: string;
  phone: string;
  location: string;
  linkedin: string;
  github: string;
  summary: string;
  skills: string[];
  experience: WorkExp[];
  education: EduItem[];
  projects: ProjItem[];
  certifications: string[];
  achievements: string[];
}

const DEFAULT_RESUME: ResumeForm = {
  title: 'Software Engineer Resume',
  template: 'modern',
  fullName: 'Jordan Taylor',
  email: 'jordan.taylor@example.com',
  phone: '+1 (555) 234-5678',
  location: 'San Francisco, CA',
  linkedin: 'linkedin.com/in/jordantaylor',
  github: 'github.com/jordantaylor',
  summary:
    'Full-stack software engineer with 5+ years of experience building scalable TypeScript, React, and PostgreSQL web applications.',
  skills: ['TypeScript', 'React', 'Next.js', 'Node.js', 'PostgreSQL', 'pgvector', 'Docker', 'AWS'],
  experience: [
    {
      company: 'CloudScale Systems',
      role: 'Senior Software Engineer',
      location: 'Remote',
      startDate: 'Jan 2022',
      endDate: '',
      current: true,
      bullets: [
        'Architected a bulk document processing pipeline handling 10,000+ daily files with persistent queuing.',
        'Reduced API latency by 38% through PostgreSQL indexing and semantic caching.',
      ],
    },
  ],
  education: [
    {
      institution: 'State University',
      degree: 'B.S.',
      fieldOfStudy: 'Computer Science',
      graduationYear: '2019',
      gpa: '3.8',
    },
  ],
  projects: [
    {
      name: 'Semantic Search Engine',
      description: 'Built a pgvector-backed retrieval system for technical documentation.',
      technologies: ['PostgreSQL', 'pgvector', 'Node.js'],
    },
  ],
  certifications: ['AWS Certified Solutions Architect – Associate'],
  achievements: ['Led engineering migration that improved deployment reliability to 99.95%'],
};

export default function ResumeBuilder() {
  const [resume, setResume] = useState<ResumeForm>(DEFAULT_RESUME);
  const [skillInput, setSkillInput] = useState('');
  const [targetRole, setTargetRole] = useState('Senior Full-Stack Engineer');
  const [targetJd, setTargetJd] = useState('');
  const [savingStatus, setSavingStatus] = useState<'idle' | 'saving' | 'saved'>('idle');
  const [aiLoading, setAiLoading] = useState<string | null>(null);
  const [aiSuggestions, setAiSuggestions] = useState<string[]>([]);
  const [exporting, setExporting] = useState<'pdf' | 'docx' | null>(null);
  const firstRender = useRef(true);

  // Load saved draft from localStorage or backend
  useEffect(() => {
    const local = localStorage.getItem('tf_resume_draft');
    if (local) {
      try {
        setResume(JSON.parse(local));
      } catch {
        // ignore
      }
    }
  }, []);

  // Debounced auto-draft saving
  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    localStorage.setItem('tf_resume_draft', JSON.stringify(resume));
    setSavingStatus('saving');
    const timer = setTimeout(async () => {
      try {
        const res = await apiFetch<{ resume: ResumeForm }>('/resumes', {
          method: 'POST',
          body: JSON.stringify(resume),
        });
        if (res.resume?.id && !resume.id) {
          setResume((prev) => ({ ...prev, id: res.resume.id }));
        }
        setSavingStatus('saved');
      } catch {
        setSavingStatus('idle');
      }
    }, 900);
    return () => clearTimeout(timer);
  }, [resume]);

  const handleImprove = async (
    mode: 'summary' | 'bullet' | 'grammar' | 'keywords',
    content: string,
    onApply: (improved: string) => void
  ) => {
    if (!content.trim()) return;
    setAiLoading(mode);
    setAiSuggestions([]);
    try {
      const res = await apiFetch<{ improved: string; suggestions: string[] }>('/resumes/improve', {
        method: 'POST',
        body: JSON.stringify({
          mode,
          content,
          targetRole,
          jobDescription: targetJd || undefined,
        }),
      });
      if (mode !== 'keywords') {
        onApply(res.improved);
      }
      setAiSuggestions(res.suggestions || []);
    } catch (err: any) {
      setAiSuggestions([err?.message || 'AI improvement failed']);
    } finally {
      setAiLoading(null);
    }
  };

  const handleExport = async (format: 'pdf' | 'docx') => {
    setExporting(format);
    try {
      const safeName = (resume.fullName || 'resume').replace(/[^a-zA-Z0-9_-]/g, '_');
      await downloadBlob(`/resumes/export/${format}`, resume, `${safeName}.${format}`);
    } finally {
      setExporting(null);
    }
  };

  const addSkill = () => {
    const trimmed = skillInput.trim();
    if (trimmed && !resume.skills.includes(trimmed)) {
      setResume({ ...resume, skills: [...resume.skills, trimmed] });
      setSkillInput('');
    }
  };

  return (
    <div className="space-y-6">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="text-lg font-bold text-slate-900">AI Resume Builder</h2>
          <select
            value={resume.template}
            onChange={(e) => setResume({ ...resume, template: e.target.value as ResumeForm['template'] })}
            className="rounded-lg border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700"
          >
            <option value="modern">Template: Modern ATS</option>
            <option value="classic">Template: Classic</option>
            <option value="minimal">Template: Minimal</option>
            <option value="executive">Template: Executive</option>
          </select>
          <span className="inline-flex items-center gap-1.5 text-xs text-slate-500">
            <Save className="h-3.5 w-3.5" />
            {savingStatus === 'saving' ? 'Saving draft...' : savingStatus === 'saved' ? 'Draft auto-saved' : 'Auto-save ready'}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => handleExport('pdf')}
            disabled={exporting !== null}
            className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-500 disabled:opacity-50"
          >
            {exporting === 'pdf' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
            Download PDF
          </button>
          <button
            onClick={() => handleExport('docx')}
            disabled={exporting !== null}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            {exporting === 'docx' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileDown className="h-3.5 w-3.5" />}
            Download DOCX
          </button>
        </div>
      </div>

      {aiSuggestions.length > 0 && (
        <div className="rounded-xl border border-blue-200 bg-blue-50 p-4 text-xs text-blue-900">
          <div className="font-semibold mb-1">AI Recommendations (Truthful Editing — No Fabricated Claims):</div>
          <ul className="list-disc pl-5 space-y-1">
            {aiSuggestions.map((s, i) => (
              <li key={i}>{s}</li>
            ))}
          </ul>
        </div>
      )}

      {/* Split Editor + Live Preview */}
      <div className="grid gap-6 lg:grid-cols-2">
        {/* Left: Editor */}
        <div className="space-y-5">
          {/* Personal Info */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-3">
            <h3 className="text-sm font-bold text-slate-900">Personal Information</h3>
            <div className="grid gap-3 sm:grid-cols-2">
              <input
                value={resume.fullName}
                onChange={(e) => setResume({ ...resume, fullName: e.target.value })}
                placeholder="Full Name"
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
              <input
                value={resume.email}
                onChange={(e) => setResume({ ...resume, email: e.target.value })}
                placeholder="Email"
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
              <input
                value={resume.phone}
                onChange={(e) => setResume({ ...resume, phone: e.target.value })}
                placeholder="Phone"
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
              <input
                value={resume.location}
                onChange={(e) => setResume({ ...resume, location: e.target.value })}
                placeholder="Location"
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
              <input
                value={resume.linkedin}
                onChange={(e) => setResume({ ...resume, linkedin: e.target.value })}
                placeholder="LinkedIn URL"
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
              <input
                value={resume.github}
                onChange={(e) => setResume({ ...resume, github: e.target.value })}
                placeholder="GitHub / Portfolio"
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
          </div>

          {/* Summary */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-slate-900">Professional Summary</h3>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() =>
                    handleImprove('summary', resume.summary, (improved) => setResume({ ...resume, summary: improved }))
                  }
                  disabled={aiLoading !== null}
                  className="inline-flex items-center gap-1 rounded-lg bg-indigo-50 px-2.5 py-1 text-xs font-semibold text-indigo-700 hover:bg-indigo-100"
                >
                  <Sparkles className="h-3 w-3" />
                  {aiLoading === 'summary' ? 'Improving...' : 'AI Polish'}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    handleImprove('grammar', resume.summary, (improved) => setResume({ ...resume, summary: improved }))
                  }
                  disabled={aiLoading !== null}
                  className="inline-flex items-center gap-1 rounded-lg bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-200"
                >
                  Fix Grammar
                </button>
              </div>
            </div>
            <textarea
              rows={3}
              value={resume.summary}
              onChange={(e) => setResume({ ...resume, summary: e.target.value })}
              className="w-full rounded-lg border border-slate-300 p-2.5 text-sm"
            />
            <div className="grid gap-2 sm:grid-cols-2">
              <input
                value={targetRole}
                onChange={(e) => setTargetRole(e.target.value)}
                placeholder="Target Role (for AI tailoring)"
                className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs"
              />
              <button
                type="button"
                onClick={() =>
                  handleImprove(
                    'keywords',
                    `${resume.summary} ${resume.skills.join(' ')}`,
                    () => {}
                  )
                }
                disabled={aiLoading !== null || !targetJd.trim()}
                className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50"
              >
                Suggest JD Keywords
              </button>
            </div>
            <textarea
              rows={2}
              value={targetJd}
              onChange={(e) => setTargetJd(e.target.value)}
              placeholder="Optional: Paste target Job Description for keyword recommendations..."
              className="w-full rounded-lg border border-slate-200 bg-slate-50 p-2 text-xs"
            />
          </div>

          {/* Skills */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-3">
            <h3 className="text-sm font-bold text-slate-900">Skills</h3>
            <div className="flex gap-2">
              <input
                value={skillInput}
                onChange={(e) => setSkillInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    addSkill();
                  }
                }}
                placeholder="Add a skill (e.g. Kubernetes)"
                className="flex-1 rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
              />
              <button
                type="button"
                onClick={addSkill}
                className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white"
              >
                Add
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {resume.skills.map((skill) => (
                <span
                  key={skill}
                  className="inline-flex items-center gap-1 rounded-full bg-blue-50 px-2.5 py-1 text-xs font-medium text-blue-700"
                >
                  {skill}
                  <button
                    type="button"
                    onClick={() => setResume({ ...resume, skills: resume.skills.filter((s) => s !== skill) })}
                    className="text-blue-400 hover:text-blue-700"
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>
          </div>

          {/* Work Experience */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">Work Experience</h3>
              <button
                type="button"
                onClick={() =>
                  setResume({
                    ...resume,
                    experience: [
                      ...resume.experience,
                      { company: '', role: '', location: '', startDate: '', endDate: '', current: false, bullets: [''] },
                    ],
                  })
                }
                className="inline-flex items-center gap-1 rounded-lg bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-700"
              >
                <Plus className="h-3.5 w-3.5" /> Add Role
              </button>
            </div>
            {resume.experience.map((exp, idx) => (
              <div key={idx} className="space-y-2 rounded-xl border border-slate-200 p-3">
                <div className="grid gap-2 sm:grid-cols-2">
                  <input
                    value={exp.role}
                    onChange={(e) => {
                      const next = [...resume.experience];
                      next[idx] = { ...exp, role: e.target.value };
                      setResume({ ...resume, experience: next });
                    }}
                    placeholder="Role Title"
                    className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                  />
                  <input
                    value={exp.company}
                    onChange={(e) => {
                      const next = [...resume.experience];
                      next[idx] = { ...exp, company: e.target.value };
                      setResume({ ...resume, experience: next });
                    }}
                    placeholder="Company"
                    className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                  />
                  <input
                    value={exp.startDate}
                    onChange={(e) => {
                      const next = [...resume.experience];
                      next[idx] = { ...exp, startDate: e.target.value };
                      setResume({ ...resume, experience: next });
                    }}
                    placeholder="Start Date (e.g. Jan 2022)"
                    className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                  />
                  <input
                    value={exp.endDate}
                    onChange={(e) => {
                      const next = [...resume.experience];
                      next[idx] = { ...exp, endDate: e.target.value };
                      setResume({ ...resume, experience: next });
                    }}
                    placeholder="End Date (or check Current)"
                    className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                  />
                </div>
                <div className="space-y-1.5">
                  {exp.bullets.map((b, bIdx) => (
                    <div key={bIdx} className="flex gap-1.5">
                      <input
                        value={b}
                        onChange={(e) => {
                          const next = [...resume.experience];
                          const bullets = [...exp.bullets];
                          bullets[bIdx] = e.target.value;
                          next[idx] = { ...exp, bullets };
                          setResume({ ...resume, experience: next });
                        }}
                        placeholder="Achievement bullet..."
                        className="flex-1 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          handleImprove('bullet', b, (improved) => {
                            const next = [...resume.experience];
                            const bullets = [...exp.bullets];
                            bullets[bIdx] = improved;
                            next[idx] = { ...exp, bullets };
                            setResume({ ...resume, experience: next });
                          })
                        }
                        className="rounded-lg bg-indigo-50 px-2 py-1 text-[11px] font-semibold text-indigo-700"
                        title="AI Polish Bullet"
                      >
                        AI
                      </button>
                    </div>
                  ))}
                  <div className="flex justify-between pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        const next = [...resume.experience];
                        next[idx] = { ...exp, bullets: [...exp.bullets, ''] };
                        setResume({ ...resume, experience: next });
                      }}
                      className="text-xs font-medium text-blue-600 hover:underline"
                    >
                      + Add bullet
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setResume({ ...resume, experience: resume.experience.filter((_, i) => i !== idx) })
                      }
                      className="inline-flex items-center gap-1 text-xs text-rose-600 hover:underline"
                    >
                      <Trash2 className="h-3 w-3" /> Remove
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Right: Live Resume Preview */}
        <div className="rounded-2xl border border-slate-200 bg-white p-8 shadow-sm h-fit sticky top-6">
          <div className="mb-3 flex items-center justify-between border-b border-slate-100 pb-2 text-xs text-slate-400">
            <span>LIVE ATS PREVIEW ({resume.template.toUpperCase()})</span>
            <span>US Letter</span>
          </div>

          <div
            className={`space-y-4 text-slate-900 ${
              resume.template === 'classic' ? 'font-serif' : 'font-sans'
            }`}
          >
            <div
              className={
                resume.template === 'executive'
                  ? 'border-l-4 border-blue-800 pl-4'
                  : resume.template === 'modern'
                  ? 'border-b-2 border-blue-600 pb-3'
                  : 'border-b border-slate-200 pb-3'
              }
            >
              <h1 className="text-2xl font-bold tracking-tight">{resume.fullName || 'Your Name'}</h1>
              <p className="mt-1 text-xs text-slate-600">
                {[resume.email, resume.phone, resume.location, resume.linkedin, resume.github]
                  .filter(Boolean)
                  .join('  •  ')}
              </p>
            </div>

            {resume.summary && (
              <div>
                <h2 className="text-xs font-bold uppercase tracking-wider text-blue-800">Professional Summary</h2>
                <p className="mt-1 text-xs leading-relaxed text-slate-700">{resume.summary}</p>
              </div>
            )}

            {resume.skills.length > 0 && (
              <div>
                <h2 className="text-xs font-bold uppercase tracking-wider text-blue-800">Technical Skills</h2>
                <p className="mt-1 text-xs text-slate-700">{resume.skills.join(' • ')}</p>
              </div>
            )}

            {resume.experience.length > 0 && (
              <div>
                <h2 className="text-xs font-bold uppercase tracking-wider text-blue-800">Work Experience</h2>
                <div className="mt-2 space-y-3">
                  {resume.experience.map((exp, i) => (
                    <div key={i}>
                      <div className="flex items-baseline justify-between">
                        <span className="text-xs font-bold text-slate-900">
                          {exp.role || 'Role'} — {exp.company || 'Company'}
                        </span>
                        <span className="text-[11px] text-slate-500">
                          {exp.startDate} {exp.startDate ? '–' : ''} {exp.current ? 'Present' : exp.endDate}
                        </span>
                      </div>
                      <ul className="mt-1 list-disc space-y-0.5 pl-4 text-xs text-slate-700">
                        {exp.bullets.filter(Boolean).map((b, bi) => (
                          <li key={bi}>{b}</li>
                        ))}
                      </ul>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {resume.projects.length > 0 && (
              <div>
                <h2 className="text-xs font-bold uppercase tracking-wider text-blue-800">Projects</h2>
                <div className="mt-1.5 space-y-2">
                  {resume.projects.map((p, i) => (
                    <div key={i}>
                      <div className="text-xs font-bold">{p.name}</div>
                      <p className="text-xs text-slate-700">{p.description}</p>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {resume.education.length > 0 && (
              <div>
                <h2 className="text-xs font-bold uppercase tracking-wider text-blue-800">Education</h2>
                <div className="mt-1 space-y-1">
                  {resume.education.map((edu, i) => (
                    <div key={i} className="text-xs text-slate-700">
                      <span className="font-semibold">
                        {edu.degree} {edu.fieldOfStudy ? `in ${edu.fieldOfStudy}` : ''}
                      </span>{' '}
                      — {edu.institution} {edu.graduationYear ? `(${edu.graduationYear})` : ''}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
