/*!
 * Copyright (c) 2024 PLANKA Software GmbH
 * Licensed under the Fair Use License: https://github.com/plankanban/planka/blob/master/LICENSE.md
 */

// Labels are matched between boards by name. A label without a name has
// nothing to match on except its colour, so unnamed labels only match an
// unnamed label of the same colour. Matching every unnamed label to the
// first unnamed label on the destination board would merge labels of
// different colours into one.
const findMatchingLabel = (labels, label) =>
  labels.find((candidate) =>
    label.name
      ? candidate.name === label.name
      : !candidate.name && candidate.color === label.color,
  );

module.exports = {
  findMatchingLabel,
};
