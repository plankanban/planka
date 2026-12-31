const { expect } = require('chai');

const { findMatchingLabel } = require('../../utils/label-matching');

describe('label-matching', () => {
  describe('#findMatchingLabel(labels, label)', () => {
    const labels = [
      { id: '1', name: 'Bug', color: 'berry-red' },
      { id: '2', name: null, color: 'midnight-blue' },
      { id: '3', name: null, color: 'fresh-salad' },
    ];

    it('matches a named label by name', () => {
      expect(findMatchingLabel(labels, { name: 'Bug', color: 'egg-yellow' })).to.deep.equal(
        labels[0],
      );
    });

    it('does not match a named label that is not on the board', () => {
      expect(findMatchingLabel(labels, { name: 'Feature', color: 'berry-red' })).to.equal(
        undefined,
      );
    });

    it('matches an unnamed label only to an unnamed label of the same colour', () => {
      expect(findMatchingLabel(labels, { name: null, color: 'fresh-salad' })).to.deep.equal(
        labels[2],
      );
    });

    it('does not merge an unnamed label into an unnamed label of another colour', () => {
      expect(findMatchingLabel(labels, { name: null, color: 'berry-red' })).to.equal(undefined);
    });

    it('does not match an unnamed label to a named label of the same colour', () => {
      expect(findMatchingLabel([labels[0]], { name: null, color: 'berry-red' })).to.equal(
        undefined,
      );
    });
  });
});
