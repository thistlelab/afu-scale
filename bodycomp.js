const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const rounded = (n, scale) => Math.round(n * scale) / scale;

export function calcBmi(weightKg, heightCm) {
  if (![weightKg,heightCm].every(v => Number.isFinite(v) && v > 0)) return null;
  return rounded(weightKg / ((heightCm/100) ** 2), 100);
}

export function estimateBodyComposition({weightKg:w, heightCm:h, age, sex, impedances=[], calibrationOffset=0}) {
  const bmi = calcBmi(w,h);
  if (bmi === null || !Number.isFinite(age) || age <= 0) return null;
  const male = ['male','m','man','男','1'].includes(String(sex).trim().toLowerCase());
  const r = impedances.map(Number).find(v => v >= 100 && v <= 1500) ?? null;
  // Segal equations are fatness-specific; pick one from the impedance-free BMI estimate,
  // because the lean equation itself underestimates fat in heavier people.
  const bmiFat = 1.2*bmi + 0.23*age - (male ? 10.8 : 0) - 5.4;
  let base = bmiFat, model;
  if (r === null) {
    model = 'deurenberg_bmi_fallback';
  } else {
    const h2 = h*h;
    let ffm;
    if (male) {
      ffm = 9.33285 + .00066360*h2 - .02117*r + .62854*w - .12380*age;
      model = 'segal_3a_male_lt20';
      if (bmiFat >= 20) {
        ffm = 14.52435 + .00088580*h2 - .02999*r + .42688*w - .07002*age;
        model = 'segal_3b_male_ge20';
      }
    } else {
      ffm = 10.43485 + .00064602*h2 - .01397*r + .42087*w;
      model = 'segal_3c_female_lt30';
      if (bmiFat >= 30) {
        ffm = 9.37938 + .00091186*h2 - .01466*r + .29990*w - .07012*age;
        model = 'segal_3d_female_ge30';
      }
    }
    base = 100*(w-clamp(ffm, w*.35, w*.97))/w;
  }
  const bf = clamp(base + Number(calibrationOffset || 0), male ? 3 : 8, 60);
  const bone = male ? 4.5 : 4, muscle = clamp(100-bf-bone,20,95);
  const result = {bmi, resistance_ohm:r === null ? null : rounded(r,100), has_impedance:r !== null,
    estimation_model:model, body_fat_percent:rounded(bf,10), fat_mass_kg:rounded(w*bf/100,10),
    fat_free_mass_kg:rounded(w*(100-bf)/100,10)};
  for (const [name,percent] of Object.entries({bone,muscle, water:clamp((100-bf)*.70,25,80),
    protein:clamp((100-bf)*.238,5,35), skeletal_muscle:clamp(muscle*.527,10,70),
    subcutaneous_fat:clamp(bf*.72,1,bf)})) {
    result[name+'_percent'] = rounded(percent,10);
    result[name+'_mass_kg'] = rounded(w*percent/100,10);
  }
  return result;
}

// US Navy circumference method (Hodgdon & Beckett 1984, metric form). Women also need hip girth.
export function navyBodyFat({sex, heightCm:h, waistCm:waist, neckCm:neck, hipCm:hip}) {
  const male = ['male','m','man','男','1'].includes(String(sex).trim().toLowerCase());
  const female = ['female','f','woman','女','0'].includes(String(sex).trim().toLowerCase());
  const valid = v => Number.isFinite(v) && v > 0;
  if (!valid(h) || !valid(waist) || !valid(neck)) return null;
  let bf;
  if (male) {
    if (waist <= neck) return null;
    bf = 495/(1.0324 - .19077*Math.log10(waist-neck) + .15456*Math.log10(h)) - 450;
  } else if (female) {
    if (!valid(hip) || waist+hip <= neck) return null;
    bf = 495/(1.29579 - .35004*Math.log10(waist+hip-neck) + .22100*Math.log10(h)) - 450;
  } else return null;
  return Number.isFinite(bf) && bf > 0 && bf < 75 ? rounded(bf,10) : null;
}
