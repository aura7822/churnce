import React, { useState } from 'react';

export const LiquiditySimulator: React.FC<{ onJumpToLiquidityScene: () => void }> = ({
  onJumpToLiquidityScene,
}) => {
  const [monthlySessions, setMonthlySessions] = useState(12500);
  const [frictionRate, setFrictionRate] = useState(6.2);
  const [avgCartValueKes, setAvgCartValueKes] = useState(24000);
  const [discountPct, setDiscountPct] = useState(20);

  const failedCheckouts = Math.round(monthlySessions * (frictionRate / 100));
  const trappedLiquidityKes = Math.round(failedCheckouts * avgCartValueKes);
  const wastedDiscountSavedKes = Math.round(trappedLiquidityKes * 0.65 * (discountPct / 100));
  const recoveredLiquidityKes = Math.round(trappedLiquidityKes * 0.829);
  const escrowedReserveKes = Math.round(trappedLiquidityKes * 0.12);

  return (
    <section id="liquidity" className="border-t border-[#D5C7B2] py-16">
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6 mb-10">
        <div>
          <p className="text-xs font-mono-tabular text-[#7A1C2E] tracking-wider uppercase mb-2 font-semibold">
            Liquidity Engine Operations · For Data Scientists &amp; Business Analysts
          </p>
          <h2 className="font-display text-4xl font-bold tracking-tight text-[#231712]">
            KES Capital &amp; Retention Liquidity Model
          </h2>
          <p className="text-sm text-[#4D342A] max-w-2xl mt-2 leading-relaxed">
            Designed for data scientists and business analysts to quantify KES revenue trapped by product defects, suppress margin-eroding discounts until fixes are verified, and attribute unlocked recovery liquidity.
          </p>
        </div>
        <button
          type="button"
          onClick={onJumpToLiquidityScene}
          className="sharp-press px-5 py-2.5 text-xs font-semibold bg-[#231712] hover:bg-[#34221B] text-[#F7F3EB] border border-[#231712] transition-colors whitespace-nowrap shrink-0 self-start lg:self-auto"
        >
          Watch Liquidity Scene (00:30.5)
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        <div className="lg:col-span-5 bg-[#FBF8F2] border border-[#C7B8A2] p-6 flex flex-col justify-between gap-6">
          <div>
            <h3 className="text-sm font-semibold text-[#231712] pb-3 mb-5 border-b border-[#D5C7B2]">
              01. Checkout Telemetry Parameters
            </h3>

            <div className="space-y-5">
              <div>
                <div className="flex justify-between text-xs mb-2">
                  <span className="text-[#4D342A]">Monthly Checkout Attempts</span>
                  <span className="font-mono-tabular text-[#231712] font-semibold">
                    {monthlySessions.toLocaleString()}
                  </span>
                </div>
                <input
                  type="range"
                  min={2000}
                  max={50000}
                  step={500}
                  value={monthlySessions}
                  onChange={(e) => setMonthlySessions(Number(e.target.value))}
                  className="sharp-slider w-full cursor-pointer"
                />
              </div>

              <div>
                <div className="flex justify-between text-xs mb-2">
                  <span className="text-[#4D342A]">Friction / Timeout Rate (%)</span>
                  <span className="font-mono-tabular text-[#9A5B13] font-semibold">
                    {frictionRate.toFixed(1)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={1}
                  max={18}
                  step={0.2}
                  value={frictionRate}
                  onChange={(e) => setFrictionRate(Number(e.target.value))}
                  className="sharp-slider w-full cursor-pointer"
                />
              </div>

              <div>
                <div className="flex justify-between text-xs mb-2">
                  <span className="text-[#4D342A]">Average Order / Cart Value (KES)</span>
                  <span className="font-mono-tabular text-[#231712] font-semibold">
                    KES {avgCartValueKes.toLocaleString()}
                  </span>
                </div>
                <input
                  type="range"
                  min={5000}
                  max={100000}
                  step={1000}
                  value={avgCartValueKes}
                  onChange={(e) => setAvgCartValueKes(Number(e.target.value))}
                  className="sharp-slider w-full cursor-pointer"
                />
              </div>

              <div>
                <div className="flex justify-between text-xs mb-2">
                  <span className="text-[#4D342A]">Suppressed Win-Back Discount (%)</span>
                  <span className="font-mono-tabular text-[#7A1C2E] font-semibold">
                    {discountPct}%
                  </span>
                </div>
                <input
                  type="range"
                  min={5}
                  max={40}
                  step={5}
                  value={discountPct}
                  onChange={(e) => setDiscountPct(Number(e.target.value))}
                  className="sharp-slider w-full cursor-pointer"
                />
              </div>
            </div>
          </div>

          <div className="bg-[#EFE7D8] border border-[#C7B8A2] p-4 text-xs text-[#4D342A] leading-relaxed">
            <span className="text-[#231712] font-semibold">Analyst Guardrail Policy:</span> Outbound win-back promotions remain suppressed while <span className="font-mono-tabular text-[#7A1C2E] font-semibold">customer_message_eligible = false</span>, preventing KES margin bleed on unresolved defects.
          </div>
        </div>

        <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="bg-[#FBF8F2] border border-[#C7B8A2] p-6 flex flex-col justify-between">
            <div>
              <div className="text-xs font-mono-tabular text-[#9A5B13] font-semibold uppercase mb-2">
                01. Trapped Checkout Liquidity
              </div>
              <div className="text-2xl lg:text-3xl font-mono-tabular font-bold text-[#231712] mb-2">
                KES {trappedLiquidityKes.toLocaleString()}
              </div>
            </div>
            <p className="text-xs text-[#4D342A] pt-4 border-t border-[#D5C7B2]">
              {failedCheckouts.toLocaleString()} stalled checkout sessions isolated monthly before silent churn.
            </p>
          </div>

          <div className="bg-[#FBF8F2] border border-[#C7B8A2] p-6 flex flex-col justify-between">
            <div>
              <div className="text-xs font-mono-tabular text-[#7A1C2E] font-semibold uppercase mb-2">
                02. Wasted Promo Margin Saved
              </div>
              <div className="text-2xl lg:text-3xl font-mono-tabular font-bold text-[#7A1C2E] mb-2">
                +KES {wastedDiscountSavedKes.toLocaleString()}
              </div>
            </div>
            <p className="text-xs text-[#4D342A] pt-4 border-t border-[#D5C7B2]">
              Unnecessary {discountPct}% discount campaigns suppressed automatically during active defects.
            </p>
          </div>

          <div className="bg-[#FBF8F2] border border-[#C7B8A2] p-6 flex flex-col justify-between">
            <div>
              <div className="text-xs font-mono-tabular text-[#6E5649] font-semibold uppercase mb-2">
                03. Escrowed Recovery Reserve
              </div>
              <div className="text-2xl lg:text-3xl font-mono-tabular font-bold text-[#231712] mb-2">
                KES {escrowedReserveKes.toLocaleString()}
              </div>
            </div>
            <p className="text-xs text-[#4D342A] pt-4 border-t border-[#D5C7B2]">
              Held in reserve for payment retry routing and priority outreach once release is verified.
            </p>
          </div>

          <div className="bg-[#231712] border-2 border-[#7A1C2E] p-6 flex flex-col justify-between">
            <div>
              <div className="text-xs font-mono-tabular text-[#F3B3BF] font-semibold uppercase mb-2">
                04. Unlocked Recovery Liquidity
              </div>
              <div className="text-2xl lg:text-3xl font-mono-tabular font-bold text-[#F7F3EB] mb-2">
                KES {recoveredLiquidityKes.toLocaleString()}
              </div>
            </div>
            <p className="text-xs text-[#D5C7B2] pt-4 border-t border-[#4D342A]">
              82.9% of trapped high-intent checkout value unlocked after verified engineering fix.
            </p>
          </div>
        </div>
      </div>
    </section>
  );
};
