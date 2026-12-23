import { useState, useCallback } from 'react';
import { COMMERCIAL_SCENES, COMMERCIAL_TOTAL_DURATION, getSceneAtTime } from './data/churnceStoryboard';
import { CommercialPlayer } from './components/CommercialPlayer';
import { LiquiditySimulator } from './components/LiquiditySimulator';

function formatShortTime(sec: number): string {
  const whole = Math.floor(sec);
  const tenths = Math.floor((sec - whole) * 10);
  return `00:${String(whole).padStart(2, '0')}.${tenths}`;
}

export default function App() {
  const [currentTime, setCurrentTime] = useState(0);
  const [seekRequest, setSeekRequest] = useState<{ time: number; seq: number } | null>(null);
  const [exportSeq, setExportSeq] = useState(0);

  const activeScene = getSceneAtTime(currentTime);

  const jumpToTime = useCallback((time: number) => {
    setSeekRequest((prev) => ({ time, seq: (prev?.seq ?? 0) + 1 }));
    const el = document.getElementById('commercial');
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, []);

  return (
    <div className="min-h-screen bg-[#F7F3EB] text-[#231712]">
      {/* Strict 3-Zone Top Bar Contract: Brand — 4 Single-Line Links — 1 Primary Action */}
      <header className="sticky top-0 z-30 bg-[#231712] border-b border-[#4D342A] text-[#F7F3EB]">
        <div className="max-w-[1440px] mx-auto px-6 py-4 flex items-center justify-between gap-8">
          <a
            href="#commercial"
            className="font-display text-2xl font-bold tracking-tight text-[#F7F3EB] whitespace-nowrap shrink-0"
          >
            CHURNCE
          </a>

          <nav className="hidden md:flex items-center gap-8 text-sm font-medium text-[#D5C7B2]">
            <a
              href="#commercial"
              className="hover:text-[#F7F3EB] transition-colors whitespace-nowrap shrink-0"
            >
              Commercial Film
            </a>
            <a
              href="#workflow"
              className="hover:text-[#F7F3EB] transition-colors whitespace-nowrap shrink-0"
            >
              Workflow Specs
            </a>
            <a
              href="#liquidity"
              className="hover:text-[#F7F3EB] transition-colors whitespace-nowrap shrink-0"
            >
              Liquidity Engine
            </a>
            <a
              href="#script"
              className="hover:text-[#F7F3EB] transition-colors whitespace-nowrap shrink-0"
            >
              Narration Script
            </a>
          </nav>

          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={() => {
                setExportSeq((s) => s + 1);
                document.getElementById('commercial')?.scrollIntoView({ behavior: 'smooth' });
              }}
              className="sharp-press px-5 py-2.5 text-xs font-semibold bg-[#7A1C2E] hover:bg-[#962339] text-[#F7F3EB] border border-[#F7F3EB]/40 transition-colors whitespace-nowrap shrink-0"
            >
              Export Video
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-[1440px] mx-auto px-6">
        {/* Hero Broadcast Commercial Stage */}
        <section id="commercial" className="pt-8 pb-14">
          <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6 mb-6">
            <div>
              <div className="text-xs font-mono-tabular text-[#6E5649] mb-2">
                <span>For Data Scientists &amp; Business Analysts</span>
                <span className="mx-2 text-[#B8A696]" aria-hidden="true">·</span>
                <span>{COMMERCIAL_TOTAL_DURATION.toFixed(0)} Seconds</span>
                <span className="mx-2 text-[#B8A696]" aria-hidden="true">·</span>
                <span>KES Liquidity Reporting</span>
              </div>
              <h1 className="font-display text-4xl sm:text-5xl font-bold tracking-tight text-[#231712] max-w-4xl [text-wrap:balance]">
                Understand the friction. Improve the experience. Bring customers back.
              </h1>
            </div>
            <p className="text-sm text-[#4D342A] max-w-md leading-relaxed">
              Built for data scientists and business analysts—walk through Churnce from Manifest V3 observation and the ten-second review gate to Google Gemma causal diagnosis, KES Liquidity Engine protection, and verified re-engagement.
            </p>
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-stretch">
            {/* Primary 16:9 Video Player */}
            <div className="xl:col-span-8">
              <CommercialPlayer
                currentTime={currentTime}
                onTimeChange={setCurrentTime}
                seekRequest={seekRequest}
                exportRequestSeq={exportSeq}
              />
            </div>

            {/* Live Synced Stage Inspector Panel */}
            <aside className="xl:col-span-4 bg-[#FBF8F2] border border-[#231712] p-6 flex flex-col justify-between gap-5">
              <div>
                <div className="flex items-center justify-between text-xs font-mono-tabular text-[#4D342A] pb-3 mb-4 border-b border-[#D5C7B2]">
                  <span className="text-[#7A1C2E] font-semibold">
                    ACTIVE SCENE {String(activeScene.index).padStart(2, '0')} / {String(COMMERCIAL_SCENES.length).padStart(2, '0')}
                  </span>
                  <span>
                    {formatShortTime(activeScene.startTime)} – {formatShortTime(activeScene.endTime)}
                  </span>
                </div>

                <h2 className="font-display text-2xl font-bold text-[#231712] mb-1">
                  {activeScene.chapterTitle}
                </h2>
                <p className="text-xs font-mono-tabular text-[#6E5649] mb-4">
                  {activeScene.subsystem}
                </p>

                <div className="bg-[#EFE7D8] border border-[#C7B8A2] p-4 mb-4">
                  <div className="text-[11px] font-mono-tabular text-[#6E5649] uppercase mb-1">
                    {activeScene.keyMetricLabel}
                  </div>
                  <div className="text-lg font-mono-tabular font-semibold text-[#7A1C2E]">
                    {activeScene.keyMetricValue}
                  </div>
                </div>

                <div className="mb-4">
                  <div className="text-xs font-mono-tabular text-[#4D342A] mb-2">
                    {activeScene.payloadTitle}
                  </div>
                  <pre className="bg-[#231712] border border-[#4D342A] p-3.5 text-[11px] font-mono-tabular text-[#F7F3EB] overflow-x-auto leading-relaxed">
                    {activeScene.payloadCode}
                  </pre>
                </div>
              </div>

              <div className="pt-3 border-t border-[#D5C7B2]">
                <div className="text-xs font-semibold text-[#231712] mb-2">Operational Notes</div>
                <ul className="space-y-1.5 text-xs text-[#4D342A] leading-relaxed">
                  {activeScene.operationsSummary.map((item, idx) => (
                    <li key={idx}>• {item}</li>
                  ))}
                </ul>
              </div>
            </aside>
          </div>
        </section>

        {/* Interactive 8-Stage Operational Architecture Grid */}
        <section id="workflow" className="border-t border-[#D5C7B2] py-16">
          <div className="mb-10">
            <p className="text-xs font-mono-tabular text-[#7A1C2E] font-semibold uppercase tracking-wider mb-2">
              End-to-End Architecture
            </p>
            <h2 className="font-display text-4xl font-bold tracking-tight text-[#231712]">
              Eight-Stage Operational Workflow
            </h2>
            <p className="text-sm text-[#4D342A] max-w-2xl mt-2">
              Select any stage below to jump the commercial video directly to its demonstration and inspect the underlying system contracts.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
            {COMMERCIAL_SCENES.map((scene) => {
              const isSelected = activeScene.id === scene.id;
              return (
                <button
                  key={scene.id}
                  type="button"
                  onClick={() => jumpToTime(scene.startTime + 0.05)}
                  className={`sharp-press text-left p-5 border transition-colors flex flex-col justify-between gap-4 focus-visible:outline-2 focus-visible:outline-[#7A1C2E] ${
                    isSelected
                      ? 'bg-[#231712] border-[#7A1C2E] text-[#F7F3EB]'
                      : 'bg-[#FBF8F2] border-[#C7B8A2] hover:border-[#231712] text-[#231712]'
                  }`}
                >
                  <div>
                    <div className="flex items-center justify-between text-xs font-mono-tabular mb-3">
                      <span className={isSelected ? 'text-[#F3B3BF] font-semibold' : 'text-[#7A1C2E] font-semibold'}>
                        {formatShortTime(scene.startTime)} – {formatShortTime(scene.endTime)}
                      </span>
                      <span className={isSelected ? 'text-[#C6B4A3]' : 'text-[#6E5649]'}>
                        {(scene.endTime - scene.startTime).toFixed(1)}s
                      </span>
                    </div>
                    <h3 className={`text-base font-semibold mb-1 ${isSelected ? 'text-[#F7F3EB]' : 'text-[#231712]'}`}>
                      {scene.chapterTitle}
                    </h3>
                    <p className={`text-xs leading-relaxed ${isSelected ? 'text-[#D5C7B2]' : 'text-[#4D342A]'}`}>
                      {scene.broadcastSubhead}
                    </p>
                  </div>

                  <div
                    className={`pt-3 border-t text-xs font-mono-tabular font-semibold ${
                      isSelected
                        ? 'border-[#4D342A] text-[#F3B3BF]'
                        : 'border-[#D5C7B2] text-[#7A1C2E]'
                    }`}
                  >
                    {scene.keyMetricValue}
                  </div>
                </button>
              );
            })}
          </div>
        </section>

        {/* Interactive Liquidity Engine Simulator */}
        <LiquiditySimulator onJumpToLiquidityScene={() => jumpToTime(30.55)} />

        {/* Complete Narration Script & Shot List */}
        <section id="script" className="border-t border-[#D5C7B2] py-16">
          <div className="mb-8">
            <p className="text-xs font-mono-tabular text-[#7A1C2E] font-semibold uppercase tracking-wider mb-2">
              Broadcast Transcript
            </p>
            <h2 className="font-display text-4xl font-bold tracking-tight text-[#231712]">
              Commercial Voiceover &amp; Shot List
            </h2>
          </div>

          <div className="border border-[#231712] bg-[#FBF8F2] overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#231712] bg-[#231712] text-xs font-mono-tabular text-[#F7F3EB] uppercase">
                  <th className="py-3.5 px-4 whitespace-nowrap">Timecode</th>
                  <th className="py-3.5 px-4 whitespace-nowrap">Stage</th>
                  <th className="py-3.5 px-4">Voiceover Narration</th>
                  <th className="py-3.5 px-4 whitespace-nowrap">Verified Metric</th>
                  <th className="py-3.5 px-4 whitespace-nowrap text-right">Cue</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#D5C7B2] text-sm">
                {COMMERCIAL_SCENES.map((scene) => {
                  const isCurrent = activeScene.id === scene.id;
                  return (
                    <tr
                      key={scene.id}
                      className={isCurrent ? 'bg-[#F3E3E6]' : 'hover:bg-[#EFE7D8] transition-colors'}
                    >
                      <td className="py-4 px-4 font-mono-tabular text-xs text-[#7A1C2E] font-semibold whitespace-nowrap align-top">
                        {formatShortTime(scene.startTime)} – {formatShortTime(scene.endTime)}
                      </td>
                      <td className="py-4 px-4 align-top whitespace-nowrap">
                        <div className="font-semibold text-[#231712]">{scene.chapterTitle}</div>
                        <div className="text-xs text-[#6E5649] mt-0.5">{scene.subsystem}</div>
                      </td>
                      <td className="py-4 px-4 text-[#34221B] leading-relaxed max-w-xl align-top">
                        &ldquo;{scene.voiceover}&rdquo;
                      </td>
                      <td className="py-4 px-4 font-mono-tabular text-xs text-[#4D342A] whitespace-nowrap align-top">
                        {scene.keyMetricValue}
                      </td>
                      <td className="py-4 px-4 text-right align-top whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => jumpToTime(scene.startTime + 0.05)}
                          className="sharp-press px-3 py-1.5 text-xs font-medium bg-[#231712] hover:bg-[#7A1C2E] text-[#F7F3EB] border border-[#231712] whitespace-nowrap transition-colors"
                        >
                          Jump
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      </main>

      {/* Quiet Footer */}
      <footer className="border-t border-[#4D342A] bg-[#231712] text-[#D5C7B2]">
        <div className="max-w-[1440px] mx-auto px-6 py-8 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 text-xs">
          <div>
            <span className="font-semibold text-[#F7F3EB]">CHURNCE</span>
            <span className="mx-2 text-[#6E5649]" aria-hidden="true">·</span>
            <span>Understand the friction. Improve the experience. Bring customers back.</span>
          </div>
          <div className="flex items-center gap-6">
            <a
              href="/assets/aistudio/Churnce_Complete_Project_Documentation_021acd33.pdf"
              target="_blank"
              rel="noreferrer"
              className="hover:text-[#F7F3EB] underline underline-offset-4"
            >
              Project Specification (PDF)
            </a>
            <a href="#commercial" className="hover:text-[#F7F3EB]">
              Back to Top
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}
