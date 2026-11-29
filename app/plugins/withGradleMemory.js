const { withGradleProperties } = require('@expo/config-plugins');

/**
 * Build release memuat banyak library native (termasuk VLC untuk live): beri Gradle lebih banyak memori,
 * karena bawaan (2 GB heap, 512 MB metaspace) hampir habis di tahap packaging.
 */
module.exports = function withGradleMemory(config) {
  return withGradleProperties(config, (c) => {
    const set = (key, value) => {
      const i = c.modResults.findIndex((x) => x.type === 'property' && x.key === key);
      if (i >= 0) c.modResults[i].value = value;
      else c.modResults.push({ type: 'property', key, value });
    };
    set('org.gradle.jvmargs', '-Xmx4096m -XX:MaxMetaspaceSize=1536m -Dfile.encoding=UTF-8');
    return c;
  });
};
