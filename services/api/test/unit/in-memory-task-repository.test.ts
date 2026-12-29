import { InMemoryTaskRepository } from "../support/fakes.js";
import { describeTaskRepository } from "../support/task-repository-contract.js";

describeTaskRepository("InMemoryTaskRepository", () => {
  const repository = new InMemoryTaskRepository();
  return Promise.resolve({
    repository,
    ownerId: crypto.randomUUID(),
    strangerId: crypto.randomUUID(),
    storedEvents: () => Promise.resolve(repository.events),
  });
});
