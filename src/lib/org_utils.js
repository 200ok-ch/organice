import { List, Map, fromJS } from 'immutable';
import _ from 'lodash';
import { curry } from 'lodash/fp';
import changelogContent from 'bundle-text:../../changelog.org';
import { formatDistanceToNow, parse } from 'date-fns';

import generateId from './id_generator';
import { attributedStringToRawText } from './export_org';
import substituteTemplateVariables from './capture_template_substitution';
import { dateForTimestamp } from './timestamps';

export const STATIC_FILE_PREFIX = 'organice_internal_';

/** The paths of the loaded files with unsynced edits, e.g. an archive file that is not open. */
export const unsyncedFilePaths = (files) =>
  files
    .filter((file, path) => file.get('isDirty') && !path.startsWith(STATIC_FILE_PREFIX))
    .keySeq();

function generateHash(list) {
  return new Promise((resolve, reject) => {
    if (crypto.subtle) {
      crypto.subtle
        .digest(
          {
            name: 'SHA-256',
          },
          new Uint8Array(list)
        )
        .then((hashArray) => {
          resolve(_.values(new Uint8Array(hashArray)).join(''));
        });
    } else {
      console.warn('crypto.subtle module is not available, returning an empty bogus hash.');
      resolve('');
    }
  });
}

export const changelogHash = () => {
  return new Promise((resolve, reject) => {
    generateHash(changelogContent.split('').map((c) => c.charCodeAt(0))).then((hash) => {
      resolve(hash);
    });
  });
};

export const indexAndHeaderWithId = (headers, headerId) => {
  const headerIndex = indexOfHeaderWithId(headers, headerId);
  return { headerIndex, header: headers.get(headerIndex) };
};

export const indexOfHeaderWithId = (headers, headerId) => {
  return headers.findIndex((header) => header.get('id') === headerId);
};

export const headerWithId = (headers, headerId) => {
  return headers.get(indexOfHeaderWithId(headers, headerId));
};

const subheaderIndexRangeForHeaderIndex = (headers, headerIndex) => {
  const header = headers.get(headerIndex);

  const afterHeaders = headers.slice(headerIndex + 1);
  const nextSiblingHeaderIndex = afterHeaders.findIndex((siblingHeader) => {
    return siblingHeader.get('nestingLevel') <= header.get('nestingLevel');
  });

  if (nextSiblingHeaderIndex === -1) {
    return [headerIndex + 1, headers.size];
  } else {
    return [headerIndex + 1, headerIndex + 1 + nextSiblingHeaderIndex];
  }
};

const subheaderIndexRangeForHeaderId = (headers, headerId) => {
  const headerIndex = indexOfHeaderWithId(headers, headerId);
  return subheaderIndexRangeForHeaderIndex(headers, headerIndex);
};

export const subheaderIndicesOfHeaderWithId = (headers, headerId) => {
  let [begin, end] = subheaderIndexRangeForHeaderId(headers, headerId);
  return _.range(begin, end);
};

export const subheadersOfHeaderWithIndex = (headers, headerIndex) => {
  let [begin, end] = subheaderIndexRangeForHeaderIndex(headers, headerIndex);
  return headers.slice(begin, end);
};

export const subheadersOfHeaderWithId = (headers, headerId) => {
  let [begin, end] = subheaderIndexRangeForHeaderId(headers, headerId);
  return headers.slice(begin, end);
};

export const numSubheadersOfHeaderWithId = (headers, headerId) =>
  subheadersOfHeaderWithId(headers, headerId).size;

// Whether the header already is right before or after the target, a
// header of the same level (`position` is 'before' or 'after').
export const isHeaderInPlace = (headers, headerId, targetId, position) => {
  const [first, second] = position === 'before' ? [headerId, targetId] : [targetId, headerId];
  const firstTreeSize = 1 + numSubheadersOfHeaderWithId(headers, first);
  return (
    indexOfHeaderWithId(headers, first) + firstTreeSize === indexOfHeaderWithId(headers, second)
  );
};

export const directParentOfHeaderWithId = (headers, headerId) => {
  const { header, headerIndex } = indexAndHeaderWithId(headers, headerId);

  for (let i = headerIndex - 1; i >= 0; --i) {
    const previousHeader = headers.get(i);

    if (previousHeader.get('nestingLevel') === header.get('nestingLevel') - 1) {
      return previousHeader;
    }

    if (previousHeader.get('nestingLevel') < header.get('nestingLevel')) {
      return null;
    }
  }

  return null;
};

export const directParentIdOfHeaderWithId = (headers, headerId) => {
  const parent = directParentOfHeaderWithId(headers, headerId);
  if (!parent) {
    return null;
  } else {
    return parent.get('id');
  }
};

export const parentIdOfHeaderWithId = (headers, headerId) => {
  const { header, headerIndex } = indexAndHeaderWithId(headers, headerId);

  const previousHeaders = headers.slice(0, headerIndex);
  const parentHeader = previousHeaders.findLast(
    (previousHeader) => previousHeader.get('nestingLevel') < header.get('nestingLevel')
  );

  if (!parentHeader) {
    return null;
  }

  return parentHeader.get('id');
};

export const inheritedValueOfProperty = (headers, headerIndex, property) => {
  const headerProp = headers
    .getIn([headerIndex, 'propertyListItems'])
    .find((item) => item.get('property') === property);
  if (headerProp) {
    return headerProp.get('value');
  }
  const parentId = parentIdOfHeaderWithId(headers, headers.getIn([headerIndex, 'id']));
  if (parentId) {
    const parentHeaderIndex = indexOfHeaderWithId(headers, parentId);
    return inheritedValueOfProperty(headers, parentHeaderIndex, property);
  }
  return null;
};

export const indexOfPreviousSibling = (headers, headerIndex) => {
  const nestingLevel = headers.getIn([headerIndex, 'nestingLevel']);

  for (let i = headerIndex - 1; i >= 0; --i) {
    const header = headers.get(i);

    if (header.get('nestingLevel') < nestingLevel) {
      return null;
    }

    if (header.get('nestingLevel') === nestingLevel) {
      return i;
    }
  }

  return null;
};

const isHeaderVisible = (headers, headerId) => {
  const parentHeaderId = parentIdOfHeaderWithId(headers, headerId);
  if (!parentHeaderId) {
    return true;
  }

  const parentHeader = headerWithId(headers, parentHeaderId);
  return parentHeader.get('opened') && isHeaderVisible(headers, parentHeader.get('id'));
};

export const nextVisibleHeaderAfterIndex = (headers, headerIndex) => {
  const followingHeaders = headers.slice(headerIndex + 1);
  return followingHeaders.find((header) => isHeaderVisible(headers, header.get('id')));
};

export const previousVisibleHeaderAfterIndex = (headers, headerIndex) => {
  const previousHeaders = headers.slice(0, headerIndex).reverse();
  return previousHeaders.find((header) => isHeaderVisible(headers, header.get('id')));
};

export const openDirectParent = (state, headerId) => {
  const parentHeaderId = directParentIdOfHeaderWithId(state.get('headers'), headerId);
  if (parentHeaderId !== null) {
    const parentHeaderIndex = indexOfHeaderWithId(state.get('headers'), parentHeaderId);
    state = state.setIn(['headers', parentHeaderIndex, 'opened'], true);
  }

  return state;
};

export const getOpenHeaderPaths = (headers) => {
  let openedHeaders = [];
  for (let i = 0; i < headers.size; ++i) {
    const header = headers.get(i);
    if (!header.get('opened')) {
      continue;
    }

    const title = header.getIn(['titleLine', 'rawTitle']);

    const subheaders = subheadersOfHeaderWithId(headers, header.get('id'));
    const openSubheaderPaths = getOpenHeaderPaths(subheaders);

    if (openSubheaderPaths.length > 0) {
      openSubheaderPaths.forEach((openedSubheaderPath) => {
        openedHeaders.push([title].concat(openedSubheaderPath));
      });
    } else {
      openedHeaders.push([title]);
    }

    i += subheaders.size;
  }

  return openedHeaders;
};

export const getSelectedHeader = (state) => {
  const path = state.org.present.get('path');
  const file = state.org.present.getIn(['files', path], Map());
  const headerId = file.get('selectedHeaderId');
  const headers = file.get('headers');
  if (!headers) {
    return null;
  }
  const headerIdx = indexOfHeaderWithId(headers, headerId);
  if (headerIdx === -1) {
    return null;
  }
  return file.getIn(['headers', headerIdx]);
};

// Statistics cookies such as [1/3] or [33%] change whenever a child header
// does, so they can't be part of what identifies a header.
const withoutStatisticsCookies = (title) =>
  title
    .replace(/\[\d*(?:\/\d*|%)\]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

export const headerWithPath = (headers, headerPath) => {
  if (headerPath.size === 0) {
    return null;
  }

  const pathTitle = substituteTemplateVariables(headerPath.first())[0].trim();
  const topLevelHeaderWithTitle = (titleMatches) =>
    headers.find(
      (header) =>
        titleMatches(header.getIn(['titleLine', 'rawTitle']).trim()) &&
        parentIdOfHeaderWithId(headers, header.get('id')) === null
    );

  // An exact match wins, so that a path keeps its target if a sibling only
  // differs by its statistics cookies.
  const pathTitleWithoutCookies = withoutStatisticsCookies(pathTitle);
  const firstHeader =
    topLevelHeaderWithTitle((title) => title === pathTitle) ||
    topLevelHeaderWithTitle((title) => withoutStatisticsCookies(title) === pathTitleWithoutCookies);
  if (!firstHeader) {
    return null;
  }

  if (headerPath.size === 1) {
    return firstHeader;
  }

  const subheaders = subheadersOfHeaderWithId(headers, firstHeader.get('id'));
  return headerWithPath(subheaders, headerPath.rest());
};

export const openHeaderWithPath = (headers, headerPath, maxNestingLevel = 1) => {
  if (headerPath.size === 0) {
    return headers;
  }

  const firstTitle = headerPath.first();
  const headerIndex = headers.findIndex((header) => {
    const rawTitle = header.getIn(['titleLine', 'rawTitle']);
    const nestingLevel = header.get('nestingLevel');
    return rawTitle === firstTitle && nestingLevel <= maxNestingLevel;
  });
  if (headerIndex === -1) {
    return headers;
  }

  headers = headers.update(headerIndex, (header) => header.set('opened', true));

  let subheaders = subheadersOfHeaderWithId(headers, headers.getIn([headerIndex, 'id']));
  subheaders = openHeaderWithPath(subheaders, headerPath.rest(), maxNestingLevel + 1);

  headers = headers
    .take(headerIndex + 1)
    .concat(subheaders)
    .concat(headers.takeLast(headers.size - (headerIndex + 1 + subheaders.size)));

  return headers;
};

const tablePartContainsCellId = (tablePart, cellId) =>
  tablePart
    .get('contents')
    .some((row) => row.get('contents').some((cell) => cell.get('id') === cellId));

const doesAttributedStringContainTableCellId = (parts, cellId) =>
  parts
    .filter((part) => ['table', 'list'].includes(part.get('type')))
    .some((part) =>
      part.get('type') === 'table'
        ? tablePartContainsCellId(part, cellId)
        : part
            .get('items')
            .some((item) => doesAttributedStringContainTableCellId(item.get('contents'), cellId))
    );

export const headerThatContainsTableCellId = (headers, cellId) =>
  headers.find((header) =>
    doesAttributedStringContainTableCellId(header.get('description'), cellId)
  );

export const pathAndPartOfTimestampItemWithIdInAttributedString = (parts, timestampId) =>
  parts
    .map((part, partIndex) => {
      if (part.get('type') === 'timestamp' && part.get('id') === timestampId) {
        return {
          path: [partIndex],
          timestampPart: part,
        };
      } else if (part.get('type') === 'list') {
        return part
          .get('items')
          .map((item, itemIndex) => {
            let pathAndPart = pathAndPartOfTimestampItemWithIdInAttributedString(
              item.get('contents'),
              timestampId
            );
            if (pathAndPart) {
              const { path, timestampPart } = pathAndPart;
              return {
                path: [partIndex, 'items', itemIndex, 'contents'].concat(path),
                timestampPart,
              };
            } else {
              let pathAndPart = pathAndPartOfTimestampItemWithIdInAttributedString(
                item.get('titleLine'),
                timestampId
              );
              if (pathAndPart) {
                const { path, timestampPart } = pathAndPart;
                return {
                  path: [partIndex, 'items', itemIndex, 'titleLine'].concat(path),
                  timestampPart,
                };
              } else {
                return null;
              }
            }
          })
          .filter((result) => result)
          .first();
      } else if (part.get('type') === 'table') {
        return part
          .get('contents')
          .map((row, rowIndex) => {
            return row
              .get('contents')
              .map((cell, cellIndex) => {
                const pathAndPart = pathAndPartOfTimestampItemWithIdInAttributedString(
                  cell.get('contents'),
                  timestampId
                );
                if (pathAndPart) {
                  const { path, timestampPart } = pathAndPart;
                  return {
                    path: [
                      partIndex,
                      'contents',
                      rowIndex,
                      'contents',
                      cellIndex,
                      'contents',
                    ].concat(path),
                    timestampPart,
                  };
                } else {
                  return null;
                }
              })
              .filter((result) => result)
              .first();
          })
          .filter((result) => result)
          .first();
      } else {
        return null;
      }
    })
    .filter((result) => result)
    .first();

export const listPartContainsItemId = (listPart, itemId) =>
  listPart.get('items').some((item) => item.get('id') === itemId);

export const headerThatContainsListItemId = (headers, listItemId) => {
  const pathAndPart = pathAndPartOfListItemWithIdInHeaders(headers, listItemId);
  const headerIndex = pathAndPart.path[0];
  return headers.get(headerIndex);
};

export const pathAndPartOfListItemWithIdInAttributedString = (parts, listItemId) =>
  parts
    .map((part, partIndex) => {
      if (part.get('type') === 'list') {
        return part
          .get('items')
          .map((item, itemIndex) => {
            if (item.get('id') === listItemId) {
              return {
                path: [partIndex, 'items', itemIndex],
                listItemPart: item,
              };
            } else {
              const pathAndPart = pathAndPartOfListItemWithIdInAttributedString(
                item.get('contents'),
                listItemId
              );
              if (pathAndPart) {
                const { path, listItemPart } = pathAndPart;
                return {
                  path: [partIndex, 'items', itemIndex, 'contents'].concat(path),
                  listItemPart,
                };
              } else {
                return null;
              }
            }
          })
          .filter((result) => result)
          .first();
      } else {
        return null;
      }
    })
    .filter((result) => result)
    .first();

export const pathAndPartOfTableContainingCellIdInAttributedString = (parts, cellId) =>
  parts
    .map((part, partIndex) => {
      if (part.get('type') === 'table') {
        if (tablePartContainsCellId(part, cellId)) {
          return { path: [partIndex], tablePart: part };
        } else {
          return null;
        }
      } else if (part.get('type') === 'list') {
        return part
          .get('items')
          .map((item, itemIndex) => {
            const pathAndPart = pathAndPartOfTableContainingCellIdInAttributedString(
              item.get('contents'),
              cellId
            );
            if (pathAndPart) {
              const { path, tablePart } = pathAndPart;
              return {
                path: [partIndex, 'items', itemIndex, 'contents'].concat(path),
                tablePart,
              };
            } else {
              return null;
            }
          })
          .filter((result) => result)
          .first();
      } else {
        return null;
      }
    })
    .filter((result) => result)
    .first();

export const pathAndPartOfListContainingItemIdInHeaders = (headers, itemId) =>
  headers
    .map((header, headerIndex) => {
      const pathAndPart = pathAndPartOfListContainingItemIdInAttributedString(
        header.get('description'),
        itemId
      );
      if (!pathAndPart) {
        return null;
      }

      const { path, listPart } = pathAndPart;
      return {
        path: [headerIndex, 'description'].concat(path),
        listPart,
      };
    })
    .filter((result) => !!result)
    .first();

export const pathAndPartOfListContainingItemIdInAttributedString = (parts, itemId) =>
  parts
    .map((part, partIndex) => {
      if (part.get('type') === 'list') {
        if (listPartContainsItemId(part, itemId)) {
          return { path: [partIndex], listPart: part };
        } else {
          return part
            .get('items')
            .map((item, itemIndex) => {
              const pathAndPart = pathAndPartOfListContainingItemIdInAttributedString(
                item.get('contents'),
                itemId
              );
              if (!!pathAndPart) {
                const { path, listPart } = pathAndPart;
                return {
                  path: [partIndex, 'items', itemIndex, 'contents'].concat(path),
                  listPart,
                };
              } else {
                return null;
              }
            })
            .filter((result) => !!result)
            .first();
        }
      } else {
        return null;
      }
    })
    .filter((result) => !!result)
    .first();

export const pathAndPartOfTimestampItemWithIdInHeaders = (headers, timestampId) => {
  const makeResult = (headerIndex, pathAndPart, localPath) => ({
    path: [headerIndex, ...localPath].concat(pathAndPart.path),
    timestampPart: pathAndPart.timestampPart,
  });

  return headers
    .map((header, headerIndex) => {
      let localPath = ['titleLine', 'title'];
      let pathAndPart = pathAndPartOfTimestampItemWithIdInAttributedString(
        header.getIn(localPath),
        timestampId
      );
      if (pathAndPart) return makeResult(headerIndex, pathAndPart, localPath);

      localPath = ['description'];
      pathAndPart = pathAndPartOfTimestampItemWithIdInAttributedString(
        header.getIn(localPath),
        timestampId
      );
      if (pathAndPart) return makeResult(headerIndex, pathAndPart, localPath);

      localPath = ['logNotes'];
      pathAndPart = pathAndPartOfTimestampItemWithIdInAttributedString(
        header.getIn(localPath),
        timestampId
      );
      if (pathAndPart) return makeResult(headerIndex, pathAndPart, localPath);

      pathAndPart = header
        .get('propertyListItems')
        .map((propertyListItem, propertyListItemIndex) => {
          if (!propertyListItem.get('value')) {
            return null;
          }

          const plistPathAndPart = pathAndPartOfTimestampItemWithIdInAttributedString(
            propertyListItem.get('value'),
            timestampId
          );
          localPath = ['propertyListItems', propertyListItemIndex, 'value'];
          if (plistPathAndPart) return makeResult(headerIndex, plistPathAndPart, localPath);

          return null;
        })
        .filter((result) => result)
        .first();
      if (pathAndPart) {
        return pathAndPart;
      }

      return null;
    })
    .filter((result) => result)
    .first();
};

export const pathAndPartOfListItemWithIdInHeaders = (headers, listItemId) =>
  headers
    .map((header, headerIndex) => {
      const pathAndPart = pathAndPartOfListItemWithIdInAttributedString(
        header.get('description'),
        listItemId
      );
      if (!pathAndPart) {
        return null;
      }

      const { path, listItemPart } = pathAndPart;
      return {
        path: [headerIndex, 'description'].concat(path),
        listItemPart,
      };
    })
    .filter((result) => result)
    .first();

export const pathAndPartOfTableContainingCellIdInHeaders = (headers, cellId) =>
  headers
    .map((header, headerIndex) => {
      const pathAndPart = pathAndPartOfTableContainingCellIdInAttributedString(
        header.get('description'),
        cellId
      );
      if (!pathAndPart) {
        return null;
      }

      const { path, tablePart } = pathAndPart;
      return {
        path: [headerIndex, 'description'].concat(path),
        tablePart,
      };
    })
    .filter((result) => result)
    .first();

export const updateTableContainingCellId = (headers, cellId, updaterCallbackGenerator) => {
  const { path, tablePart } = pathAndPartOfTableContainingCellIdInHeaders(headers, cellId);

  const rowIndexContainingCellId = tablePart
    .get('contents')
    .findIndex((row) => row.get('contents').some((cell) => cell.get('id') === cellId));
  const columnIndexContainingCellId = tablePart
    .getIn(['contents', rowIndexContainingCellId, 'contents'])
    .findIndex((cell) => cell.get('id') === cellId);

  return headers.updateIn(
    path.concat(['contents']),
    updaterCallbackGenerator(rowIndexContainingCellId, columnIndexContainingCellId)
  );
};

export const newEmptyTableRowLikeRows = (rows) =>
  rows
    .get(0)
    .set('id', generateId())
    .update('contents', (contents) =>
      contents.map((cell) =>
        cell.set('id', generateId()).set('contents', List()).set('rawContents', '')
      )
    );

export const newEmptyTableCell = () =>
  fromJS({
    id: generateId(),
    contents: [],
    rawContents: '',
  });

export const newListPart = () =>
  fromJS({
    type: 'list',
    id: generateId(),
    items: [],
    bulletCharacter: '-',
    numberTerminatorCharacter: null,
    isOrdered: false,
  });

export const newListPartLikePart = (part) => part.set('id', generateId()).set('items', new List());

export const newListItem = () =>
  fromJS({
    id: generateId(),
    titleLine: [],
    contents: [],
    forceNumber: null,
    isCheckbox: false,
  });

export const parentListItemWithIdInHeaders = (headers, listItemId) => {
  const pathAndPart = pathAndPartOfListItemWithIdInHeaders(headers, listItemId);
  let { path } = pathAndPart;
  return headers.getIn(path.slice(0, path.length - 4));
};

export const updateListContainingListItemId = (headers, listItemId, updaterCallbackGenerator) => {
  const { path, listPart } = pathAndPartOfListContainingItemIdInHeaders(headers, listItemId);

  const itemIndexContainingId = listPart
    .get('items')
    .findIndex((item) => item.get('id') === listItemId);

  return headers.updateIn(path.concat(['items']), updaterCallbackGenerator(itemIndexContainingId));
};

export const updateContentsWithListItemAddition = (parts, listItem, listPart = null) => {
  if (parts.size === 0 || parts.last().get('type') !== 'list') {
    const insertIdx = parts.size;
    if (!!listPart) {
      parts = parts.insert(insertIdx, newListPartLikePart(listPart));
    } else {
      parts = parts.insert(insertIdx, newListPart());
    }
  }

  return parts.map((part) => {
    switch (part.get('type')) {
      case 'list':
        return part.update('items', (items) => items.push(listItem));
      default:
        return part;
    }
  });
};

export const timestampWithIdInAttributedString = (parts, timestampId) => {
  if (!parts) {
    return null;
  }

  const pathAndPart = pathAndPartOfTimestampItemWithIdInAttributedString(parts, timestampId);
  if (pathAndPart) {
    return pathAndPart.timestampPart;
  } else {
    return null;
  }
};

export const timestampWithId = (headers, timestampId) =>
  headers
    .map(
      (header) =>
        timestampWithIdInAttributedString(header.getIn(['titleLine', 'title']), timestampId) ||
        timestampWithIdInAttributedString(header.get('description'), timestampId) ||
        timestampWithIdInAttributedString(header.get('logNotes'), timestampId) ||
        header
          .get('propertyListItems')
          .map((propertyListItem) =>
            timestampWithIdInAttributedString(propertyListItem.get('value'), timestampId)
          )
          .filter((result) => result)
          .first()
    )
    .find((result) => result);

export const customFormatDistanceToNow = (datetime) => {
  return formatDistanceToNow(datetime, { addSuffix: true });
};

export const todoKeywordSetForKeyword = (todoKeywordSets, keyword) =>
  todoKeywordSets.find((keywordSet) => keywordSet.get('keywords').contains(keyword)) ||
  todoKeywordSets.first();

export const isTodoKeywordCompleted = (todoKeywordSets, keyword) =>
  todoKeywordSetForKeyword(todoKeywordSets, keyword).get('completedKeywords').includes(keyword);

export const extractAllOrgTags = (headers) =>
  headers
    .flatMap((h) => h.getIn(['titleLine', 'tags']))
    .toSet()
    .sort();

export const extractAllOrgProperties = (headers) =>
  headers
    .map((h) => {
      const propertyList = h.get('propertyListItems');
      return propertyList.map((property) => {
        const prop = property.get('property');
        const valParts = property.get('value'); // lineParts, see parser
        const val = attributedStringToRawText(valParts);
        return [prop, val];
      });
    })
    .filter((x) => !x.isEmpty())
    .flatten();

export const computeAllPropertyNames = (allOrgProperties) =>
  allOrgProperties
    .map(([x]) => x)
    .toSet()
    .sort();

export const computeAllPropertyValuesFor = (allOrgProperties, propertyName) =>
  // toLowerCase() because property names (keys) are case-insensitive:
  // https://orgmode.org/manual/Property-Syntax.html
  allOrgProperties
    .filter(([x]) => x.toLowerCase() === propertyName.toLowerCase())
    .map(([_, y]) => y)
    .toSet()
    .sort();

/**
 * Returns `true` if the header has content, i.e. description.
 * Subheaders do not count as content.
 */
export const hasHeaderContent = (header) =>
  header.get('rawDescription') ||
  !header.get('planningItems').isEmpty() ||
  !header.get('propertyListItems').isEmpty() ||
  !header.get('logNotes').isEmpty() ||
  !header.get('logBookEntries').isEmpty();

/**
 * Returns a function which takes a `todoKeyword` which then returns
 * if said `todoKeyword` is in any `todoKeywordSets` states.
 * @param {Object} todoKeywordSets
 */
export const createIsTodoKeywordInDoneState = (todoKeywordSets) => {
  return (todoKeyword) =>
    todoKeywordSets.some((x) => x.get('completedKeywords').includes(todoKeyword));
};

// Regular planning items in org are written directly below headline and have type SCHEDULED, DEADLINE, CLOSED.
export const isRegularPlanningItem = (x) => !x.get('type').startsWith('TIMESTAMP_');

export const getPlanningItemTypeText = (planningItem) =>
  isRegularPlanningItem(planningItem) ? planningItem.get('type') : 'TIMESTAMP';

export const getTodoKeywordSetsAsFlattenedArray = (state) => {
  return state
    .get('todoKeywordSets')
    .flatMap((todoKeywordSet) => {
      return todoKeywordSet.get('keywords');
    })
    .toSet()
    .toJS();
};

/** Regular expression of file extensions to validate a filename. */
export const orgFileExtensions = /\.org(_archive)?$/;

/** '[[https://example.com][Bob]]' -> 'Bob'; a link without a description becomes its target. */
export const replaceLinksWithDescription = (text) =>
  text.replace(/\[\[([^\]]*)\](?:\[([^\]]*)\])?\]/g, (_match, link, description) =>
    description === undefined ? link : description
  );

/** The archive file of `path`, like the Emacs default `org-archive-location` (`%s_archive::`). */
export const archivePathFor = (path) => `${path}_archive`;

/** The first line Emacs writes into an empty archive file (`org-insert-mode-line-in-empty-file`). */
export const ARCHIVE_FILE_MODE_LINE = '#    -*- mode: org -*-';

/** What Emacs writes into a new archive file of `path` (`org-archive-file-header-format`). */
export const archiveFilePreamble = (path) =>
  `${ARCHIVE_FILE_MODE_LINE}\n\n\nArchived entries from file ${path}\n\n`;

const addBreadcrumbs = (headers, breadcrumbs, headerId) => {
  const parent = directParentOfHeaderWithId(headers, headerId);
  if (!parent) {
    return breadcrumbs;
  }
  breadcrumbs.unshift(parent.get('titleLine').get('rawTitle'));
  return addBreadcrumbs(headers, breadcrumbs, parent.get('id'));
};

const getBreadcrumbs = (headers, headerId) => {
  return addBreadcrumbs(headers, [], headerId);
};

export const getBreadcrumbsStringFunction = (allHeaders, path) => {
  const allHeadersOfFile = allHeaders.get(path);

  let filename;
  if (path.startsWith(STATIC_FILE_PREFIX)) {
    filename = path.substring(STATIC_FILE_PREFIX.length);
  } else if (path.endsWith('.org')) {
    filename = path.substring(path.lastIndexOf('/') + 1, path.lastIndexOf('.'));
  } else {
    filename = path.substring(path.lastIndexOf('/') + 1);
  }

  return (header) => {
    let breadcrumbs = getBreadcrumbs(allHeadersOfFile, header.get('id'));
    breadcrumbs.unshift(filename);
    const maxBreadcrumbLength = Math.max(
      3,
      Math.floor((80 - 3 * breadcrumbs.length) / breadcrumbs.length)
    );
    breadcrumbs = breadcrumbs.map((b) =>
      b.length > maxBreadcrumbLength ? b.substr(0, maxBreadcrumbLength - 2) + '..' : b
    );
    return breadcrumbs.join(' > ');
  };
};

export const getTable = curry(({ filePath, headerIndex, descriptionItemIndex }, state) => {
  return state.org.present.getIn([
    'files',
    filePath,
    'headers',
    headerIndex,
    'description',
    descriptionItemIndex,
  ]);
});

export const getSelectedTable = (state) => {
  const filePath = state.org.present.get('path');
  const file = state.org.present.getIn(['files', filePath], Map());
  const headerIndex = file.get('selectedHeaderIndex');
  const descriptionItemIndex = file.get('selectedDescriptionItemIndex');
  return getTable({ filePath, headerIndex, descriptionItemIndex }, state);
};

export const getTableCell = curry(
  ({ filePath, headerIndex, descriptionItemIndex, row, column }, state) => {
    const table = getTable({ filePath, headerIndex, descriptionItemIndex }, state);
    return table.getIn(['contents', row, 'contents', column]);
  }
);

// ============================================================================
// Org Mode Habits Support
// See: https://orgmode.org/manual/Tracking-your-habits.html
// ============================================================================

/**
 * Default configuration values for habit tracking.
 * These match Emacs Org mode defaults.
 */
export const HABIT_DEFAULTS = {
  PRECEDING_DAYS: 21,
  FOLLOWING_DAYS: 7,
};

/**
 * Check if a header is a habit.
 * A habit is defined by having the STYLE property set to "habit".
 *
 * @param {Map} header - Immutable header map
 * @returns {boolean} true if the header is a habit
 */
export const isHabit = (header) => {
  if (!header || !header.get('propertyListItems')) {
    return false;
  }
  return header.get('propertyListItems').some((item) => {
    const prop = item.get('property');
    const value = item.get('value');
    return (
      prop &&
      prop.toLowerCase() === 'style' &&
      value &&
      value.some((v) => v.get('type') === 'text' && v.get('contents').trim() === 'habit')
    );
  });
};

/**
 * Parse the habit repeat interval from a timestamp.
 * Habits use the .+ repeater with an optional deadline: .+N/d[/d]
 *
 * Examples:
 *   .+1d - Repeat every 1 day
 *   .+2d/3d - At most every 2 days, at least every 3 days
 *
 * @param {Map} timestamp - Immutable timestamp map with repeater info
 * @returns {Object|null} Object with {minDays, maxDays} or null if not a habit repeater
 */
export const parseHabitRepeat = (timestamp) => {
  if (!timestamp) {
    return null;
  }

  const repeaterType = timestamp.get('repeaterType');
  if (!['.+', '+', '++'].includes(repeaterType)) {
    return null; // Habits use one of the repeater types
  }

  const repeaterUnit = timestamp.get('repeaterUnit');
  const validUnits = ['d', 'w', 'm', 'y'];
  if (!validUnits.includes(repeaterUnit)) {
    return null; // Habits only work with days, weeks, months, years
  }

  const convertToDays = (val, unit) => {
    const v = parseInt(val, 10) || 0;
    switch (unit) {
      case 'd':
        return v;
      case 'w':
        return v * 7;
      case 'm':
        return v * 30;
      case 'y':
        return v * 365;
      default:
        return v;
    }
  };

  const maxDays = convertToDays(timestamp.get('repeaterValue'), repeaterUnit) || 1;

  const deadlineValue = timestamp.get('repeaterDeadlineValue');
  const deadlineUnit = timestamp.get('repeaterDeadlineUnit') || repeaterUnit;
  const minDays = deadlineValue ? convertToDays(deadlineValue, deadlineUnit) : maxDays;

  return { minDays, maxDays };
};

/**
 * Check if a header is a valid habit with proper scheduling.
 *
 * @param {Map} header - Immutable header map
 * @returns {boolean} true if the header is a properly configured habit
 */
export const isValidHabit = (header) => {
  if (!isHabit(header)) {
    return false;
  }

  // Habits need a scheduled date with a .+ repeater
  const planningItems = header.get('planningItems');
  if (!planningItems) {
    return false;
  }

  const scheduledItem = planningItems.find((item) => item.get('type') === 'SCHEDULED');
  if (!scheduledItem) {
    return false;
  }

  const timestamp = scheduledItem.get('timestamp');
  return parseHabitRepeat(timestamp) !== null;
};

/**
 * Extract completion dates from a header's log notes.
 * Looks for lines like: - State "DONE" from "TODO" [date]
 *
 * @param {Map} header - Immutable header map
 * @returns {Array<Date>} Array of completion dates
 */
export const getHabitHistory = (header) => {
  if (!header) {
    return [];
  }

  const completionDates = [];

  const logNotes = header.get('logNotes');
  if (logNotes) {
    // Parse log notes for state change entries.
    // We process the list items if they exist, or the raw text if it's just a string.
    logNotes.forEach((part) => {
      if (part.get('type') === 'list') {
        part.get('items').forEach((item) => {
          const titleLine = item.get('titleLine');
          const raw = attributedStringToRawText(titleLine || List());

          // Match pattern: - State "DONE" from "TODO" [date]
          const stateChangeMatch = raw.match(/State\s+"([^"]+)"\s+from\s+"([^"]+)"\s+\[([^\]]+)\]/);
          if (stateChangeMatch) {
            const dateStr = stateChangeMatch[3];
            const date = parseHabitTimestamp(dateStr);
            if (date) {
              completionDates.push(date);
            }
          }
        });
      } else if (part.get('type') === 'text') {
        const contents = part.get('contents');
        const lines = contents.split('\n');
        lines.forEach((line) => {
          const stateChangeMatch = line.match(
            /State\s+"([^"]+)"\s+from\s+"([^"]+)"\s+\[([^\]]+)\]/
          );
          if (stateChangeMatch) {
            const dateStr = stateChangeMatch[3];
            const date = parseHabitTimestamp(dateStr);
            if (date) {
              completionDates.push(date);
            }
          }
        });
      }
    });
  }

  const logBookEntries = header.get('logBookEntries');
  if (logBookEntries) {
    logBookEntries.forEach((entry) => {
      const raw = entry.get('raw');
      if (raw) {
        // Match pattern: - State "DONE" from "TODO" [date]
        const stateChangeMatch = raw.match(/State\s+"([^"]+)"\s+from\s+"([^"]+)"\s+\[([^\]]+)\]/);
        if (stateChangeMatch) {
          const dateStr = stateChangeMatch[3];
          const date = parseHabitTimestamp(dateStr);
          if (date) {
            completionDates.push(date);
          }
        }
      }
    });
  }

  return completionDates.sort((a, b) => a - b);
};

/**
 * Parse a timestamp string from habit log entries.
 * Supports formats like: "2024-01-15 Mon 09:30" or "2024-01-15 Mon"
 *
 * @param {string} dateStr - Date string from log entry
 * @returns {Date|null} Parsed date or null
 */
const parseHabitTimestamp = (dateStr) => {
  try {
    // Remove the day name (e.g. "Mon", "Tue") as date-fns v2 cannot parse 'eee' and 'yyyy' together
    // Pattern matches 3 letters surrounded by spaces or at end
    const cleanDateStr = dateStr.replace(/\s+[A-Za-z]{3}(\s+|$)/, ' ').trim();

    // Try with time first
    let date = parse(cleanDateStr, 'yyyy-MM-dd HH:mm', new Date());
    if (!isNaN(date)) {
      return date;
    }
    // Try without time
    date = parse(cleanDateStr, 'yyyy-MM-dd', new Date());
    if (!isNaN(date)) {
      return date;
    }
  } catch (e) {
    // Return null if parsing fails
  }
  return null;
};

/**
 * Calculate the consistency graph for a habit.
 * Returns an array of daily consistency data points.
 *
 * Each data point has:
 * - date: The date for this point
 * - status: 'done', 'missed', 'future', 'not-scheduled', 'overdue', 'due-soon'
 *
 * @param {Map} header - Immutable header map (must be a valid habit)
 * @param {Date} viewDate - The reference date for the graph (usually today)
 * @param {Object} options - Configuration options
 * @returns {Array} Array of daily data points
 */
export const calculateHabitConsistency = (header, viewDate = new Date(), options = {}) => {
  const {
    precedingDays = HABIT_DEFAULTS.PRECEDING_DAYS,
    followingDays = HABIT_DEFAULTS.FOLLOWING_DAYS,
  } = options;

  if (!isValidHabit(header)) {
    return [];
  }

  // Get the scheduled date and repeat info
  const planningItems = header.get('planningItems');
  const scheduledItem = planningItems.find((item) => item.get('type') === 'SCHEDULED');
  const scheduledTimestamp = scheduledItem.get('timestamp');
  const repeatInfo = parseHabitRepeat(scheduledTimestamp);
  const { minDays, maxDays } = repeatInfo;

  // Get completion history
  const completionDates = getHabitHistory(header);

  // Calculate the start date for the graph
  const startDate = new Date(viewDate);
  startDate.setDate(startDate.getDate() - precedingDays);

  // Calculate the end date for the graph
  const endDate = new Date(viewDate);
  endDate.setDate(endDate.getDate() + followingDays);

  // Generate data points for each day
  const dataPoints = [];
  const currentDate = new Date(startDate);

  while (currentDate <= endDate) {
    const dataPoint = calculateDayStatus(
      currentDate,
      viewDate,
      scheduledTimestamp,
      minDays,
      maxDays,
      completionDates
    );
    dataPoints.push({
      date: new Date(currentDate),
      ...dataPoint,
    });
    currentDate.setDate(currentDate.getDate() + 1);
  }

  return dataPoints;
};

/**
 * Calculate the status for a single day in the habit graph.
 *
 * Status values (matching Org mode colors):
 * - 'done': Task was completed on this day (green in org mode)
 * - 'missed': Task was not done and deadline passed (red)
 * - 'future': Not due yet (blue)
 * - 'due-soon': Due tomorrow (yellow)
 * - 'not-scheduled': Before the initial scheduled date
 * - 'overdue': Past the max deadline
 *
 * @param {Date} day - The day to calculate status for
 * @param {Date} today - The reference date (usually today)
 * @param {Map} scheduledTimestamp - The scheduled timestamp from the habit
 * @param {number} minDays - Minimum days between completions
 * @param {number} maxDays - Maximum days between completions
 * @param {Array<Date>} completionDates - Array of completion dates
 * @returns {Object} { status, scheduledDeadline }
 */
const calculateDayStatus = (day, today, scheduledTimestamp, minDays, maxDays, completionDates) => {
  // Get the base scheduled date from the timestamp
  const baseScheduledDate = dateForTimestamp(scheduledTimestamp);

  // For the initial calculation, we need to find the most recent completion
  // before this day and calculate the expected schedule from there
  const sortedCompletions = [...completionDates].filter((d) => d <= day).sort((a, b) => b - a);
  const lastCompletion = sortedCompletions[0];

  let expectedDate;
  if (lastCompletion) {
    // Calculate when this task should be due based on last completion
    expectedDate = new Date(lastCompletion);
    expectedDate.setDate(expectedDate.getDate() + maxDays);
  } else {
    // Use the original scheduled date
    expectedDate = new Date(baseScheduledDate);
  }

  // Check if this day was a completion day
  const isCompleted = completionDates.some((d) => isSameDay(d, day));
  if (isCompleted) {
    return { status: 'done', scheduledDeadline: expectedDate };
  }

  // Calculate the "not due yet" window
  // After completion, we're not due until minDays pass
  if (lastCompletion) {
    const notDueUntil = new Date(lastCompletion);
    notDueUntil.setDate(notDueUntil.getDate() + minDays);
    // Only return 'future' if day is BEFORE notDueUntil and NOT the expected deadline day
    if (!isSameDay(day, notDueUntil) && !isSameDay(day, expectedDate) && day < notDueUntil) {
      return { status: 'future', scheduledDeadline: expectedDate };
    }
  } else {
    // Before the first scheduled date (use isSameDay to handle time component issues)
    if (!isSameDay(day, baseScheduledDate) && day < baseScheduledDate) {
      return { status: 'not-scheduled', scheduledDeadline: expectedDate };
    }
    // In the grace period before first deadline (excluding expected deadline day)
    const gracePeriodEnd = new Date(baseScheduledDate);
    gracePeriodEnd.setDate(gracePeriodEnd.getDate() + minDays);
    if (
      !isSameDay(day, gracePeriodEnd) &&
      !isSameDay(day, expectedDate) &&
      day < gracePeriodEnd &&
      day >= baseScheduledDate
    ) {
      return { status: 'future', scheduledDeadline: expectedDate };
    }
  }

  // Check if deadline is today (due-soon) - must come before overdue check
  if (isSameDay(day, expectedDate) && day <= today) {
    return { status: 'due-soon', scheduledDeadline: expectedDate };
  }

  // Check if we're past the deadline
  if (day > expectedDate && !isSameDay(day, expectedDate)) {
    return { status: 'overdue', scheduledDeadline: expectedDate };
  }

  // Check if deadline is tomorrow
  const tomorrow = new Date(today);
  tomorrow.setDate(tomorrow.getDate() + 1);
  if (isSameDay(day, tomorrow)) {
    return { status: 'due-soon', scheduledDeadline: expectedDate };
  }

  // Within the valid window
  return { status: 'scheduled', scheduledDeadline: expectedDate };
};

/**
 * Check if two dates are the same day (ignoring time).
 */
const isSameDay = (date1, date2) => {
  return (
    date1.getFullYear() === date2.getFullYear() &&
    date1.getMonth() === date2.getMonth() &&
    date1.getDate() === date2.getDate()
  );
};

/**
 * Get the next scheduled date for a habit after a given date.
 *
 * @param {Map} header - Immutable header map (must be a valid habit)
 * @param {Date} afterDate - The date after which to find the next schedule
 * @returns {Date|null} The next scheduled date or null
 */
export const getHabitNextScheduled = (header, afterDate = new Date()) => {
  if (!isValidHabit(header)) {
    return null;
  }

  const planningItems = header.get('planningItems');
  const scheduledItem = planningItems.find((item) => item.get('type') === 'SCHEDULED');
  const scheduledTimestamp = scheduledItem.get('timestamp');
  const repeatInfo = parseHabitRepeat(scheduledTimestamp);
  const { maxDays } = repeatInfo;

  const completionDates = getHabitHistory(header);
  const lastCompletion =
    completionDates.length > 0 ? completionDates[completionDates.length - 1] : null;

  const baseScheduledDate = dateForTimestamp(scheduledTimestamp);

  if (!lastCompletion) {
    return baseScheduledDate > afterDate ? baseScheduledDate : null;
  }

  // Calculate next deadline based on last completion
  const nextDeadline = new Date(lastCompletion);
  nextDeadline.setDate(nextDeadline.getDate() + maxDays);

  return nextDeadline > afterDate ? nextDeadline : null;
};
