"use client";

import InfoTip from "@/components/info-tip";
import { CountryFlag } from "@/components/stats";

export default function CountryHeader({ code, name }: { code: string; name: string }) {
  return (
    <header className="st-country-head">
      <CountryFlag country={code} decorative className="st-country-flag" />
      <div>
        <InfoTip label={`About ${name}`} heading={<h1 className="page-title">{name}</h1>}>Only ranked international matches count.</InfoTip>
      </div>
    </header>
  );
}
