# frozen_string_literal: true

# Puts a short "book info" line at the top of every reading note that sets
# book_title: title, author, year, and an outside link (book_link, e.g. the
# English edition on Goodreads) when the post has one.

require 'cgi'

Jekyll::Hooks.register :posts, :pre_render do |post|
  data = post.data
  next unless data['book_title']

  esc = ->(s) { CGI.escapeHTML(s.to_s) }
  parts = ["<em>#{esc.(data['book_title'])}</em>"]
  parts << esc.(data['book_author']) if data['book_author']
  parts[-1] += " (#{esc.(data['book_year'])})" if data['book_year']

  link = data['book_link'].to_s
  if link.start_with?('https://')
    label = data['book_link_label'] || 'Goodreads'
    parts << %(<a href="#{esc.(link)}" target="_blank" rel="noopener">#{esc.(label)} <i class="fas fa-external-link-alt fa-xs"></i></a>)
  end

  box = %(<div class="lugh-book-info"><i class="fas fa-book fa-fw me-1"></i>#{parts.join(' · ')}</div>)
  post.content = "#{box}\n\n#{post.content}"
end
