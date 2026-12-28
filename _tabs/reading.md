---
icon: fas fa-book
order: 5
---

{% comment %}
  Bookshelf of reading notes, grouped by the year the book was finished.
  Each post sets `read_date` (the day the book was finished); the post's own `date`
  is only the publishing date. Posts without `read_date` fall back to `date`.
{% endcomment %}

{% include lugh-chips.html active='Reading' %}

{% assign shelf = '' | split: '' %}
{% for post in site.categories['Reading'] %}
  {% unless post.hidden %}{% assign shelf = shelf | push: post %}{% endunless %}
{% endfor %}

<div class="lugh-bookshelf">
{% if shelf.size > 0 %}
  {% assign keyed = '' | split: '' %}
  {% for post in shelf %}
    {% assign d = post.read_date | default: post.date | date: '%Y-%m-%d' %}
    {% assign key = d | append: '|' | append: forloop.index0 %}
    {% assign keyed = keyed | push: key %}
  {% endfor %}
  {% assign keyed = keyed | sort | reverse %}

  {% assign current_year = '' %}
  {% for k in keyed %}
    {% assign parts = k | split: '|' %}
    {% assign idx = parts[1] | plus: 0 %}
    {% assign post = shelf[idx] %}
    {% assign year = parts[0] | slice: 0, 4 %}
    {% if year != current_year %}
      {% unless forloop.first %}</div>{% endunless %}
      <h2 class="lugh-year">{{ year }}</h2>
      <div class="lugh-shelf">
      {% assign current_year = year %}
    {% endif %}
    <a class="lugh-book" href="{{ post.url | relative_url }}">
      {% if post.book_cover %}
        <div class="lugh-cover lugh-cover-img" role="img" aria-label="{{ post.book_title | default: post.title | xml_escape }}" style="background-image: url('{{ post.book_cover | relative_url }}')"></div>
      {% else %}
        <div class="lugh-cover lugh-cover-empty">{{ post.book_title | default: post.title }}</div>
      {% endif %}
      <div class="lugh-book-title">{{ post.book_title | default: post.title }}</div>
      <div class="lugh-book-meta">
        {% if post.book_author %}{{ post.book_author }} · {% endif %}<span class="text-nowrap">finished {{ parts[0] | date: '%b %-d' }}</span>
      </div>
    </a>
    {% if forloop.last %}</div>{% endif %}
  {% endfor %}
{% else %}
<p class="lugh-empty">Book notes are on the way.</p>
{% endif %}
</div>
