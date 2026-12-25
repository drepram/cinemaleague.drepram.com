const prompts = {
  mainstream: "Which film is this?",
  arthouse: "Who directed this film?",
  world: "Which country is this film associated with?",
  cinephile: "Which decade did it premiere?",
};
const baseModes = Object.keys(prompts);

function shuffle(values) {
  const result = [...values];
  for (let index = result.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(Math.random() * (index + 1));
    [result[index], result[swap]] = [result[swap], result[index]];
  }
  return result;
}

function nearbyDecades(year) {
  const answerDecade = Math.floor(year / 10) * 10;
  const latestDecade = Math.max(answerDecade, Math.floor(new Date().getFullYear() / 10) * 10);
  const earliestStart = Math.max(1800, answerDecade - 30);
  const latestStart = Math.min(answerDecade, latestDecade - 30);
  const starts = [];
  for (let decade = earliestStart; decade <= latestStart; decade += 10) starts.push(decade);
  const start = starts[Math.floor(Math.random() * starts.length)] ?? Math.max(1800, Math.min(answerDecade, latestDecade - 30));
  return Array.from({ length: 4 }, (_, index) => `${start + index * 10}s`);
}

function audienceCount(film) {
  const count = Number(film.letterboxdViewers ?? film.voteCount ?? 0);
  return Number.isFinite(count) ? Math.max(0, count) : 0;
}

export function selectObscureFilms(films) {
  if (films.length < 5) return [...films];
  const logAudience = films.map((film) => Math.log1p(audienceCount(film)));
  const mean = logAudience.reduce((sum, value) => sum + value, 0) / logAudience.length;
  const deviation = Math.sqrt(logAudience.reduce((sum, value) => sum + (value - mean) ** 2, 0) / logAudience.length);
  const obscurityCutoff = mean - deviation * 0.55;
  const byAudience = films.map((film, index) => ({ film, value: logAudience[index] })).sort((a, b) => a.value - b.value);
  const minimumPoolSize = Math.min(films.length, Math.max(5, Math.ceil(films.length * 0.3)));
  const selected = byAudience.filter(({ value }) => deviation > 0 && value <= obscurityCutoff).map(({ film }) => film);
  return selected.length >= minimumPoolSize ? selected : byAudience.slice(0, minimumPoolSize).map(({ film }) => film);
}

export function createQuestions(films, mode) {
  if (![...baseModes, "mixed", "deep-cuts"].includes(mode)) throw new Error("Unknown trivia mode");
  const filmPool = mode === "deep-cuts" ? selectObscureFilms(films) : films;
  if (filmPool.length < 5) throw new Error("At least five film records are needed");
  return shuffle(filmPool).slice(0, 5).map((film) => {
    const questionMode = mode === "mixed" || mode === "deep-cuts" ? baseModes[Math.floor(Math.random() * baseModes.length)] : mode;
    let answer = film.title;
    let distractors = films.filter((item) => item.id !== film.id).map((item) => item.title);
    if (questionMode === "arthouse") {
      answer = film.director;
      distractors = films.filter((item) => item.id !== film.id).map((item) => item.director).filter((value) => value && value !== "Unknown director");
    } else if (questionMode === "world") {
      answer = film.country;
      distractors = films.filter((item) => item.id !== film.id).map((item) => item.country).filter((value) => value && value !== "Unknown country");
    } else if (questionMode === "cinephile") {
      answer = `${Math.floor(film.year / 10) * 10}s`;
      distractors = nearbyDecades(film.year).filter((decade) => decade !== answer);
    }
    const uniqueDistractors = [...new Set(distractors.filter((value) => value && value !== answer))];
    const options = shuffle([...shuffle(uniqueDistractors).slice(0, 3), answer]);
    if (options.length !== 4) throw new Error(`Not enough unique choices for ${questionMode}`);
    return {
      film: { id: film.id, title: film.title, year: film.year, country: film.country, backdropPath: film.backdropPath },
      mode: questionMode,
      prompt: prompts[questionMode],
      answer,
      options,
      answerIndex: options.indexOf(answer),
    };
  });
}

export function publicQuestion(question, index) {
  return { index, mode: question.mode, prompt: question.prompt, options: question.options, film: { id: question.film.id, backdropPath: question.film.backdropPath } };
}

// Answer keys are unique per player, so the key must identify the match as well as the round.
export function timeoutAnswerKey(matchId, roundIndex, playerId) {
  return `timeout:${matchId}:${roundIndex}:${playerId}`;
}

export function answerPoints(isCorrect, deadlineAt, submittedAt = Date.now()) {
  if (!isCorrect) return 0;
  const durationMs = 15_000;
  const remainingMs = Math.max(0, Math.min(durationMs, new Date(deadlineAt).getTime() - submittedAt));
  return 100 + Math.round(100 * remainingMs / durationMs);
}
