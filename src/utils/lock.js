const activeLocks = new Set();

export async function withLock(key, fn) {
  if (activeLocks.has(key)) {
    throw new Error('An operation is already in progress for this resource. Please try again.');
  }

  activeLocks.add(key);
  try {
    return await fn();
  } finally {
    activeLocks.delete(key);
  }
}

const jobs = new Map();
export async function enqueue(key, fn) {
  const previous = jobs.get(key) || Promise.resolve();
  const job = previous.catch(() => {}).then(fn);
  jobs.set(key, job);
  try {
    return await job;
  } finally {
    if (jobs.get(key) === job) jobs.delete(key);
  }
}
