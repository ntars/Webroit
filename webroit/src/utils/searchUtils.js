// searchUtils.js

// Utility functions for search functionality
const SearchUtils = {
  // Filter search results by type (file, folder)
  filterByType: function(results, type) {
    if (type === "all") return results; 
    return results.filter(item => item.type === type);
  },

  // Filter search results by tags
  filterByTag: function(results, tag) {
    return results.filter(item => item.tags.includes(tag));
  },

  // Search through search results by content or name
  searchInResults: function(results, query) {
    if (!query) return results;
    const lowerQuery = query.toLowerCase();
    return results.filter(item => 
      item.name.toLowerCase().includes(lowerQuery) || 
      item.content.toLowerCase().includes(lowerQuery)
    );
  }
};

module.exports = SearchUtils;