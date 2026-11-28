// index.js - Main application file

const SearchComponent = require('./components/SearchComponent');
const searchUtils = require('./utils/searchUtils');

// Initialize search component
const searchComponent = new SearchComponent();

// DOM elements
const searchInput = document.getElementById('searchInput');
const typeFilter = document.getElementById('typeFilter'); 
const searchResults = document.getElementById('searchResults');
const tagFilters = document.getElementById('tagFilters');

// Sample search data
const sampleSearchData = [
  {
    id: "file1",
    name: "document.pdf", 
    type: "file",
    tags: ["project", "important"],
    content: "This is a sample document"
  },
  {
    id: "file2",
    name: "notes.txt", 
    type: "file",
    tags: ["project", "meeting"],
    content: "Meeting notes"
  },
  {
    id: "folder1",
    name: "project_folder",
    type: "folder", 
    tags: ["work"]
  }
];

// Render search results
function renderSearchResults(results) {
  searchResults.innerHTML = '';
  
  if (results.length === 0) {
    searchResults.innerHTML = '<li>No results found</li>';
    return;
  }

  results.forEach(item => {
    const li = document.createElement('li');
    li.className = 'search-item'; 
    li.innerHTML = `
      <div>
        <strong>${item.name}</strong> (${item.type})
        <span style="float: right;">${item.tags.join(', ')}</span>
      </div>
      <div>${item.content}</div>
    `;
    
    li.addEventListener('click', () => {
      // Handle item click - open in new tab or console
      window.open(`/${item.name}`, '_blank');
    });
    
    searchResults.appendChild(li);
  });
}

// Handle search input change
function handleSearchChange() {
  const query = searchInput.value;
  
  // Filter by type
  let filteredResults = searchUtils.filterByType(sampleSearchData, typeFilter.value);
  
  // Filter by tag (if any)
  if (query) {
    filteredResults = searchUtils.searchInResults(filteredResults, query);
  }
  
  renderSearchResults(filteredResults); 
}

// Initialize search
function initialize() {
  // Render initial results
  renderSearchResults(sampleSearchData);
  
  // Setup event listeners
  searchInput.addEventListener('input', handleSearchChange);
  typeFilter.addEventListener('change', handleSearchChange); 
}

// Start the application
initialize();