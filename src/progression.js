export const dailyExperienceLimit = 100;

// Reconstruct the total from the day's paid actions, including pre-theatre saves.
export function earnedToday(profile, day) {
  const travel = profile.trips?.day === day ? profile.trips.count * 18 : 0;
  const life = profile.life?.day === day ? profile.life.used * 15 : 0;
  const commission = profile.reportDay === day ? 12 : 0;
  const companion = profile.petDay === day ? 5 : 0;
  const show = profile.show?.day === day && profile.show.phase === 'curtain' ? 5 : 0;
  return Math.min(dailyExperienceLimit, travel + life + commission + companion + show);
}

export function experienceGain(profile, day, amount) {
  return Math.min(amount, dailyExperienceLimit - earnedToday(profile, day));
}
